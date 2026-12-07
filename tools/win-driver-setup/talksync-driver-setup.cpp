// TalkSync Native Virtual Audio Driver Setup & Status Helper
// Replaces WDK devcon.exe with SetupAPI + NewDev + WinTrust (no duplicate root devnodes).
//
// Commands:
//   talksync-driver-setup.exe --status
//   talksync-driver-setup.exe --dry-run <infPath>
//   talksync-driver-setup.exe --install <infPath> [--allow-test-signed]

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <setupapi.h>
#include <newdev.h>
#include <cfgmgr32.h>
#include <devguid.h>
#include <softpub.h>
#include <wintrust.h>
#include <wincrypt.h>

#include <algorithm>
#include <cstdio>
#include <cwctype>
#include <filesystem>
#include <iostream>
#include <string>
#include <vector>

#pragma comment(lib, "setupapi.lib")
#pragma comment(lib, "newdev.lib")
#pragma comment(lib, "cfgmgr32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "wintrust.lib")
#pragma comment(lib, "crypt32.lib")

namespace fs = std::filesystem;

static const wchar_t* kHardwareId = L"Root\\talksync_TalkSyncAudio";

static std::string WideToUtf8(const std::wstring& wide) {
  if (wide.empty()) return {};
  int needed = WideCharToMultiByte(CP_UTF8, 0, wide.c_str(), static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return {};
  std::string out(static_cast<size_t>(needed), '\0');
  WideCharToMultiByte(CP_UTF8, 0, wide.c_str(), static_cast<int>(wide.size()), out.data(), needed, nullptr, nullptr);
  return out;
}

static std::string EscapeJson(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '"':  out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned int>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  return out;
}

static std::wstring ToLower(std::wstring s) {
  for (wchar_t& ch : s) {
    ch = static_cast<wchar_t>(std::towlower(ch));
  }
  return s;
}

static bool EqualsCaseInsensitive(const std::wstring& a, const std::wstring& b) {
  return ToLower(a) == ToLower(b);
}

static bool ContainsCaseInsensitive(const std::wstring& haystack, const std::wstring& needle) {
  return ToLower(haystack).find(ToLower(needle)) != std::wstring::npos;
}

static bool IsProcessElevated() {
  BOOL isAdmin = FALSE;
  PSID adminSid = nullptr;
  SID_IDENTIFIER_AUTHORITY ntAuth = SECURITY_NT_AUTHORITY;
  if (AllocateAndInitializeSid(&ntAuth, 2, SECURITY_BUILTIN_DOMAIN_RID, DOMAIN_ALIAS_RID_ADMINS, 0, 0, 0, 0, 0, 0, &adminSid)) {
    CheckTokenMembership(nullptr, adminSid, &isAdmin);
    FreeSid(adminSid);
  }
  return isAdmin == TRUE;
}

struct DevNodeSummary {
  int nodeCount = 0;
  bool installed = false;
  bool started = false;
  DWORD problemCode = 0;
};

static bool DevNodeHasHardwareId(HDEVINFO devInfoSet, SP_DEVINFO_DATA* devInfoData, const std::wstring& targetHwId) {
  DWORD regType = 0;
  DWORD requiredBytes = 0;
  SetupDiGetDeviceRegistryPropertyW(devInfoSet, devInfoData, SPDRP_HARDWAREID, &regType, nullptr, 0, &requiredBytes);
  if (requiredBytes < sizeof(wchar_t) * 2) return false;

  std::vector<wchar_t> buf(requiredBytes / sizeof(wchar_t) + 2, L'\0');
  if (!SetupDiGetDeviceRegistryPropertyW(
        devInfoSet, devInfoData, SPDRP_HARDWAREID, &regType,
        reinterpret_cast<PBYTE>(buf.data()), static_cast<DWORD>(buf.size() * sizeof(wchar_t)), nullptr)) {
    return false;
  }

  for (const wchar_t* p = buf.data(); *p != L'\0'; p += wcslen(p) + 1) {
    if (EqualsCaseInsensitive(p, targetHwId)) {
      return true;
    }
  }
  return false;
}

static DevNodeSummary QueryTalkSyncDevNodes() {
  DevNodeSummary summary;
  HDEVINFO devInfoSet = SetupDiGetClassDevsW(nullptr, L"ROOT", nullptr, DIGCF_ALLCLASSES);
  if (devInfoSet == INVALID_HANDLE_VALUE) {
    return summary;
  }

  SP_DEVINFO_DATA devInfoData{};
  devInfoData.cbSize = sizeof(SP_DEVINFO_DATA);

  for (DWORD idx = 0; SetupDiEnumDeviceInfo(devInfoSet, idx, &devInfoData); ++idx) {
    if (!DevNodeHasHardwareId(devInfoSet, &devInfoData, kHardwareId)) {
      continue;
    }

    summary.nodeCount += 1;
    summary.installed = true;

    ULONG status = 0;
    ULONG problem = 0;
    if (CM_Get_DevNode_Status(&status, &problem, devInfoData.DevInst, 0) == CR_SUCCESS) {
      if ((status & DN_STARTED) != 0) {
        summary.started = true;
        summary.problemCode = 0;
      } else if (!summary.started && summary.problemCode == 0) {
        summary.problemCode = problem;
      }
    }
  }

  SetupDiDestroyDeviceInfoList(devInfoSet);
  return summary;
}

static bool DeduplicateOrCreateRootDevNode(std::wstring* outError) {
  HDEVINFO existingSet = SetupDiGetClassDevsW(nullptr, L"ROOT", nullptr, DIGCF_ALLCLASSES);
  std::vector<DWORD> matchingIndices;

  if (existingSet != INVALID_HANDLE_VALUE) {
    SP_DEVINFO_DATA devInfoData{};
    devInfoData.cbSize = sizeof(SP_DEVINFO_DATA);
    for (DWORD idx = 0; SetupDiEnumDeviceInfo(existingSet, idx, &devInfoData); ++idx) {
      if (DevNodeHasHardwareId(existingSet, &devInfoData, kHardwareId)) {
        matchingIndices.push_back(idx);
      }
    }

    // Remove redundant duplicate nodes if devcon or earlier runs created extras (keep index 0).
    for (size_t i = matchingIndices.size(); i > 1; --i) {
      SP_DEVINFO_DATA dupData{};
      dupData.cbSize = sizeof(SP_DEVINFO_DATA);
      if (SetupDiEnumDeviceInfo(existingSet, matchingIndices[i - 1], &dupData)) {
        SetupDiCallClassInstaller(DIF_REMOVE, existingSet, &dupData);
      }
    }

    SetupDiDestroyDeviceInfoList(existingSet);
    if (!matchingIndices.empty()) {
      return true;
    }
  }

  // Create exactly one clean ROOT\MEDIA devnode.
  HDEVINFO devInfoSet = SetupDiCreateDeviceInfoList(&GUID_DEVCLASS_MEDIA, nullptr);
  if (devInfoSet == INVALID_HANDLE_VALUE) {
    *outError = L"SetupDiCreateDeviceInfoList failed";
    return false;
  }

  SP_DEVINFO_DATA devInfoData{};
  devInfoData.cbSize = sizeof(SP_DEVINFO_DATA);

  if (!SetupDiCreateDeviceInfoW(
        devInfoSet,
        L"MEDIA",
        &GUID_DEVCLASS_MEDIA,
        L"TalkSync Virtual Audio Cable",
        nullptr,
        DICD_GENERATE_ID,
        &devInfoData)) {
    *outError = L"SetupDiCreateDeviceInfoW failed (" + std::to_wstring(GetLastError()) + L")";
    SetupDiDestroyDeviceInfoList(devInfoSet);
    return false;
  }

  // HardwareId property requires MULTI_SZ (double null terminated).
  std::wstring multiSz = kHardwareId;
  multiSz.push_back(L'\0');
  multiSz.push_back(L'\0');

  if (!SetupDiSetDeviceRegistryPropertyW(
        devInfoSet,
        &devInfoData,
        SPDRP_HARDWAREID,
        reinterpret_cast<const BYTE*>(multiSz.c_str()),
        static_cast<DWORD>(multiSz.size() * sizeof(wchar_t)))) {
    *outError = L"SetupDiSetDeviceRegistryPropertyW failed (" + std::to_wstring(GetLastError()) + L")";
    SetupDiDestroyDeviceInfoList(devInfoSet);
    return false;
  }

  if (!SetupDiCallClassInstaller(DIF_REGISTERDEVICE, devInfoSet, &devInfoData)) {
    *outError = L"DIF_REGISTERDEVICE failed (" + std::to_wstring(GetLastError()) + L")";
    SetupDiDestroyDeviceInfoList(devInfoSet);
    return false;
  }

  SetupDiDestroyDeviceInfoList(devInfoSet);
  return true;
}

struct PackageInspectResult {
  bool packageValid = false;
  bool catTrusted = false;
  bool isTestCert = false;
  std::wstring signer;
  std::wstring error;
};

static std::wstring ReadSignerSubjectFromCatalog(const std::wstring& catPath) {
  HCERTSTORE hStore = nullptr;
  HCRYPTMSG hMsg = nullptr;
  DWORD encoding = 0;
  DWORD contentType = 0;
  DWORD formatType = 0;

  if (!CryptQueryObject(
        CERT_QUERY_OBJECT_FILE,
        catPath.c_str(),
        CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED,
        CERT_QUERY_FORMAT_FLAG_BINARY,
        0,
        &encoding,
        &contentType,
        &formatType,
        &hStore,
        &hMsg,
        nullptr)) {
    return L"";
  }

  std::wstring signer;
  DWORD signerInfoSize = 0;
  if (hMsg && CryptMsgGetParam(hMsg, CMSG_SIGNER_INFO_PARAM, 0, nullptr, &signerInfoSize) && signerInfoSize > 0) {
    std::vector<BYTE> signerBuf(signerInfoSize);
    if (CryptMsgGetParam(hMsg, CMSG_SIGNER_INFO_PARAM, 0, signerBuf.data(), &signerInfoSize)) {
      const CMSG_SIGNER_INFO* info = reinterpret_cast<const CMSG_SIGNER_INFO*>(signerBuf.data());
      CERT_INFO certInfo{};
      certInfo.Issuer = info->Issuer;
      certInfo.SerialNumber = info->SerialNumber;
      PCCERT_CONTEXT pCert = CertFindCertificateInStore(
        hStore, X509_ASN_ENCODING | PKCS_7_ASN_ENCODING, 0, CERT_FIND_SUBJECT_CERT, &certInfo, nullptr);
      if (pCert) {
        wchar_t nameBuf[512]{};
        if (CertGetNameStringW(pCert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, nullptr, nameBuf, 512) > 1) {
          signer = nameBuf;
        }
        CertFreeCertificateContext(pCert);
      }
    }
  }

  if (hMsg) CryptMsgClose(hMsg);
  if (hStore) CertCloseStore(hStore, 0);
  return signer;
}

static PackageInspectResult InspectDriverPackage(const std::wstring& rawInfPath) {
  PackageInspectResult res;
  std::error_code ec;
  fs::path infPath = fs::weakly_canonical(fs::path(rawInfPath), ec);
  if (ec) infPath = fs::path(rawInfPath);

  if (!fs::exists(infPath, ec) || !fs::is_regular_file(infPath, ec)) {
    res.error = L"INF file not found: " + infPath.wstring();
    return res;
  }

  fs::path dir = infPath.parent_path();
  fs::path catPath = dir / L"talksync.cat";
  fs::path sysModern = dir / L"TalkSyncAudio.sys";
  fs::path sysLegacy = dir / L"TabletAudioSample.sys";

  if (!fs::exists(catPath, ec) || !fs::is_regular_file(catPath, ec)) {
    res.error = L"Missing talksync.cat alongside INF";
    return res;
  }

  if (!fs::exists(sysModern, ec) && !fs::exists(sysLegacy, ec)) {
    res.error = L"Missing driver .sys binary alongside INF";
    return res;
  }

  res.packageValid = true;
  res.signer = ReadSignerSubjectFromCatalog(catPath.wstring());
  res.isTestCert = ContainsCaseInsensitive(res.signer, L"WDKTestCert");

  WINTRUST_FILE_INFO fileInfo{};
  fileInfo.cbStruct = sizeof(WINTRUST_FILE_INFO);
  std::wstring catWide = catPath.wstring();
  fileInfo.pcwszFilePath = catWide.c_str();

  WINTRUST_DATA winTrustData{};
  winTrustData.cbStruct = sizeof(WINTRUST_DATA);
  winTrustData.dwUIChoice = WTD_UI_NONE;
  winTrustData.fdwRevocationChecks = WTD_REVOKE_NONE;
  winTrustData.dwUnionChoice = WTD_CHOICE_FILE;
  winTrustData.dwStateAction = WTD_STATEACTION_VERIFY;
  winTrustData.pFile = &fileInfo;

  GUID action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
  LONG trustStatus = WinVerifyTrust(nullptr, &action, &winTrustData);

  winTrustData.dwStateAction = WTD_STATEACTION_CLOSE;
  WinVerifyTrust(nullptr, &action, &winTrustData);

  res.catTrusted = (trustStatus == ERROR_SUCCESS);
  if (!res.catTrusted && res.error.empty()) {
    wchar_t hexBuf[32]{};
    std::swprintf(hexBuf, 32, L"0x%08lX", static_cast<unsigned long>(trustStatus));
    res.error = std::wstring(L"Catalog signature not trusted (WinVerifyTrust=") + hexBuf + L")";
  }

  return res;
}

static void PrintStatusJson(const DevNodeSummary& s, const std::wstring& err = L"") {
  std::cout << "{"
            << "\"ok\":" << (err.empty() ? "true" : "false") << ","
            << "\"installed\":" << (s.installed ? "true" : "false") << ","
            << "\"nodeCount\":" << s.nodeCount << ","
            << "\"started\":" << (s.started ? "true" : "false") << ","
            << "\"problemCode\":" << s.problemCode;
  if (!err.empty()) {
    std::cout << ",\"error\":\"" << EscapeJson(WideToUtf8(err)) << "\"";
  }
  std::cout << "}\n";
}

int wmain(int argc, wchar_t* argv[]) {
  if (argc < 2) {
    std::cout << "{\"ok\":false,\"error\":\"Usage: --status | --dry-run <inf> | --install <inf> [--allow-test-signed]\"}\n";
    return 1;
  }

  std::wstring cmd = argv[1];

  if (cmd == L"--status") {
    DevNodeSummary s = QueryTalkSyncDevNodes();
    PrintStatusJson(s);
    return 0;
  }

  if (cmd == L"--dry-run") {
    if (argc < 3) {
      std::cout << "{\"ok\":false,\"error\":\"Missing INF path for --dry-run\"}\n";
      return 1;
    }
    PackageInspectResult pkg = InspectDriverPackage(argv[2]);
    DevNodeSummary s = QueryTalkSyncDevNodes();
    std::cout << "{"
              << "\"ok\":" << (pkg.packageValid ? "true" : "false") << ","
              << "\"packageValid\":" << (pkg.packageValid ? "true" : "false") << ","
              << "\"catTrusted\":" << (pkg.catTrusted ? "true" : "false") << ","
              << "\"isTestCert\":" << (pkg.isTestCert ? "true" : "false") << ","
              << "\"signer\":\"" << EscapeJson(WideToUtf8(pkg.signer)) << "\","
              << "\"installed\":" << (s.installed ? "true" : "false") << ","
              << "\"nodeCount\":" << s.nodeCount << ","
              << "\"started\":" << (s.started ? "true" : "false") << ","
              << "\"problemCode\":" << s.problemCode;
    if (!pkg.error.empty()) {
      std::cout << ",\"error\":\"" << EscapeJson(WideToUtf8(pkg.error)) << "\"";
    }
    std::cout << "}\n";
    return pkg.packageValid ? 0 : 1;
  }

  if (cmd == L"--install") {
    if (argc < 3) {
      std::cout << "{\"ok\":false,\"error\":\"Missing INF path for --install\"}\n";
      return 1;
    }

    bool allowTestSigned = false;
    for (int i = 3; i < argc; ++i) {
      if (std::wstring(argv[i]) == L"--allow-test-signed") {
        allowTestSigned = true;
      }
    }

    if (!IsProcessElevated()) {
      DevNodeSummary s = QueryTalkSyncDevNodes();
      PrintStatusJson(s, L"ELEVATION_REQUIRED: Administrator privilege is required to install virtual audio driver.");
      return 2;
    }

    PackageInspectResult pkg = InspectDriverPackage(argv[2]);
    if (!pkg.packageValid) {
      DevNodeSummary s = QueryTalkSyncDevNodes();
      PrintStatusJson(s, pkg.error);
      return 1;
    }

    if (!pkg.catTrusted || (pkg.isTestCert && !allowTestSigned)) {
      DevNodeSummary s = QueryTalkSyncDevNodes();
      PrintStatusJson(
        s,
        pkg.isTestCert
          ? L"UNTRUSTED_DRIVER: WDKTestCert package requires Microsoft Attestation signing for production install."
          : (pkg.error.empty() ? L"UNTRUSTED_DRIVER: Catalog signature failed WinVerifyTrust." : pkg.error)
      );
      return 3;
    }

    std::wstring nodeErr;
    if (!DeduplicateOrCreateRootDevNode(&nodeErr)) {
      DevNodeSummary s = QueryTalkSyncDevNodes();
      PrintStatusJson(s, nodeErr);
      return 4;
    }

    std::error_code ec;
    fs::path fullInf = fs::weakly_canonical(fs::path(argv[2]), ec);
    if (ec) fullInf = fs::absolute(fs::path(argv[2]), ec);
    std::wstring fullInfWide = fullInf.wstring();

    BOOL needReboot = FALSE;
    if (!DiInstallDriverW(nullptr, fullInfWide.c_str(), DIIRFLAG_FORCE_INF, &needReboot)) {
      DWORD winErr = GetLastError();
      DevNodeSummary s = QueryTalkSyncDevNodes();
      PrintStatusJson(s, L"DiInstallDriverW failed (" + std::to_wstring(winErr) + L")");
      return 5;
    }

    DevNodeSummary after = QueryTalkSyncDevNodes();
    std::cout << "{"
              << "\"ok\":" << (after.started ? "true" : "false") << ","
              << "\"installed\":" << (after.installed ? "true" : "false") << ","
              << "\"nodeCount\":" << after.nodeCount << ","
              << "\"started\":" << (after.started ? "true" : "false") << ","
              << "\"problemCode\":" << after.problemCode << ","
              << "\"needReboot\":" << (needReboot ? "true" : "false");
    if (!after.started) {
      if (after.problemCode == 52) {
        std::cout << ",\"error\":\"CODE_52: Windows rejected driver signature (Code 52). Ensure Microsoft Attestation-signed package is used.\"";
      } else if (after.problemCode != 0) {
        std::cout << ",\"error\":\"Device installed with problem code " << after.problemCode << "\"";
      } else if (needReboot) {
        std::cout << ",\"error\":\"REBOOT_REQUIRED: Reboot Windows to complete virtual audio driver start.\"";
      }
    }
    std::cout << "}\n";

    if (after.problemCode == 52) return 52;
    return after.started ? 0 : 6;
  }

  std::cout << "{\"ok\":false,\"error\":\"Unknown option\"}\n";
  return 1;
}

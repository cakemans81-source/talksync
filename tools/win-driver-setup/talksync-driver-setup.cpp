// TalkSync Native Virtual Audio Driver Setup & Status Helper
// Replaces WDK devcon.exe with SetupAPI + NewDev + WinTrust (no duplicate root devnodes).
//
// Commands:
//   talksync-driver-setup.exe --status
//   talksync-driver-setup.exe --dry-run <infPath>
//   talksync-driver-setup.exe --install <infPath> [--allow-test-signed]
//   talksync-driver-setup.exe --audio-snapshot [--preferred-virtual <hint>]
//   talksync-driver-setup.exe --audio-set-defaults <6 role IDs> [--parent-pid <pid>]
//   talksync-driver-setup.exe --audio-restore <6 role IDs> [--if-current <endpointId>]
//   talksync-driver-setup.exe --audio-watchdog <parentPid> <6 role IDs> [--if-current <endpointId>]

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <objbase.h>
#include <mmdeviceapi.h>
#include <mmreg.h>
#include <propidl.h>
#include <setupapi.h>
#include <newdev.h>
#include <cfgmgr32.h>
#include <devguid.h>
#include <softpub.h>
#include <wintrust.h>
#include <wincrypt.h>

#include <climits>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <cwctype>
#include <filesystem>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

#pragma comment(lib, "ole32.lib")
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

// ── CoreAudio Endpoint Snapshot & Default Endpoint Switcher (IPolicyConfig) ──

static const PROPERTYKEY kPkeyDeviceFriendlyName = {
  { 0xa45c254e, 0xdf1c, 0x4efd, { 0x80, 0x20, 0x67, 0xd1, 0x46, 0xa8, 0x50, 0xe0 } },
  14
};

// {870AF99C-171D-4F9E-AF0D-E63DF40C2BC9}
static const CLSID kClsidPolicyConfigClient = {
  0x870af99c, 0x171d, 0x4f9e, { 0xaf, 0x0d, 0xe6, 0x3d, 0xf4, 0x0c, 0x2b, 0xc9 }
};

// {F8679F50-850A-41CF-9C72-430F290290C8} (Windows 7 / 8 / 10 / 11 IPolicyConfig)
static const IID kIidPolicyConfig = {
  0xf8679f50, 0x850a, 0x41cf, { 0x9c, 0x72, 0x43, 0x0f, 0x29, 0x02, 0x90, 0xc8 }
};

// {568B9108-44BF-40B4-9006-86AFE5B5A620} (IPolicyConfigVista fallback)
static const IID kIidPolicyConfigVista = {
  0x568b9108, 0x44bf, 0x40b4, { 0x90, 0x06, 0x86, 0xaf, 0xe5, 0xb5, 0xa6, 0x20 }
};

struct IPolicyConfig : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE GetMixFormat(PCWSTR, WAVEFORMATEX**) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetDeviceFormat(PCWSTR, INT, WAVEFORMATEX**) = 0;
  virtual HRESULT STDMETHODCALLTYPE ResetDeviceFormat(PCWSTR) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetDeviceFormat(PCWSTR, WAVEFORMATEX*, WAVEFORMATEX*) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetProcessingPeriod(PCWSTR, INT, PINT64, PINT64) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetProcessingPeriod(PCWSTR, PINT64) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetShareMode(PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetShareMode(PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetPropertyValue(PCWSTR, BOOL, const PROPERTYKEY*, PROPVARIANT*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetPropertyValue(PCWSTR, BOOL, const PROPERTYKEY*, PROPVARIANT*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetDefaultEndpoint(PCWSTR wszDeviceId, ERole eRole) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetEndpointVisibility(PCWSTR, INT) = 0;
};

struct IPolicyConfigVista : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE GetMixFormat(PCWSTR, WAVEFORMATEX**) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetDeviceFormat(PCWSTR, INT, WAVEFORMATEX**) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetDeviceFormat(PCWSTR, WAVEFORMATEX*, WAVEFORMATEX*) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetProcessingPeriod(PCWSTR, INT, PINT64, PINT64) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetProcessingPeriod(PCWSTR, PINT64) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetShareMode(PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetShareMode(PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetPropertyValue(PCWSTR, const PROPERTYKEY*, PROPVARIANT*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetPropertyValue(PCWSTR, const PROPERTYKEY*, PROPVARIANT*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetDefaultEndpoint(PCWSTR wszDeviceId, ERole eRole) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetEndpointVisibility(PCWSTR, INT) = 0;
};

template <typename T>
struct ComScope {
  T* ptr = nullptr;
  ComScope() = default;
  ~ComScope() { Reset(); }
  ComScope(const ComScope&) = delete;
  ComScope& operator=(const ComScope&) = delete;
  void Reset() {
    if (ptr) {
      ptr->Release();
      ptr = nullptr;
    }
  }
  T** Put() {
    Reset();
    return &ptr;
  }
  T* operator->() const { return ptr; }
  explicit operator bool() const { return ptr != nullptr; }
};

struct AudioEndpointInfo {
  std::wstring id;
  std::wstring name;
  bool isVirtual = false;
  bool isDisplayAudio = false;
};

struct RoleTriplet {
  AudioEndpointInfo console;
  AudioEndpointInfo multimedia;
  AudioEndpointInfo communications;
};

static bool IsStereoMixName(const std::wstring& name) {
  return ContainsCaseInsensitive(name, L"stereo mix") ||
         ContainsCaseInsensitive(name, L"\uc2a4\ud14c\ub808\uc624 \ubbf9\uc2a4");
}

static bool IsVirtualAudioName(const std::wstring& name) {
  static const wchar_t* kKeywords[] = {
    L"talksync",
    L"vb-audio",
    L"vb-cable",
    L"cable input",
    L"cable in ",
    L"cable output",
    L"virtual",
    L"voicemeeter",
    L"blackhole",
    L"soundflower",
  };
  for (const wchar_t* kw : kKeywords) {
    if (ContainsCaseInsensitive(name, kw)) {
      return true;
    }
  }
  return IsStereoMixName(name);
}

static bool IsDisplayGpuAudioName(const std::wstring& name) {
  static const wchar_t* kDisplayKeywords[] = {
    L"nvidia",
    L"amd high definition",
    L"amd streaming",
    L"intel(r) display",
    L"hd audio driver for display",
  };
  for (const wchar_t* kw : kDisplayKeywords) {
    if (ContainsCaseInsensitive(name, kw)) {
      return true;
    }
  }
  return false;
}

static std::wstring ReadEndpointFriendlyName(IMMDevice* device) {
  if (!device) return L"";
  ComScope<IPropertyStore> store;
  if (FAILED(device->OpenPropertyStore(STGM_READ, store.Put())) || !store) {
    return L"";
  }
  PROPVARIANT var;
  PropVariantInit(&var);
  std::wstring out;
  if (SUCCEEDED(store->GetValue(kPkeyDeviceFriendlyName, &var)) && var.vt == VT_LPWSTR && var.pwszVal) {
    out = var.pwszVal;
  }
  PropVariantClear(&var);
  return out;
}

static AudioEndpointInfo ReadEndpointInfo(IMMDevice* device) {
  AudioEndpointInfo info;
  if (!device) return info;

  LPWSTR rawId = nullptr;
  if (SUCCEEDED(device->GetId(&rawId)) && rawId) {
    info.id = rawId;
    CoTaskMemFree(rawId);
  }
  info.name = ReadEndpointFriendlyName(device);
  info.isVirtual = IsVirtualAudioName(info.name);
  info.isDisplayAudio = IsDisplayGpuAudioName(info.name);
  return info;
}

static std::vector<AudioEndpointInfo> EnumerateActiveEndpoints(IMMDeviceEnumerator* enumerator, EDataFlow flow) {
  std::vector<AudioEndpointInfo> out;
  if (!enumerator) return out;

  ComScope<IMMDeviceCollection> coll;
  if (FAILED(enumerator->EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE, coll.Put())) || !coll) {
    return out;
  }

  UINT count = 0;
  if (FAILED(coll->GetCount(&count))) return out;

  for (UINT i = 0; i < count; ++i) {
    ComScope<IMMDevice> dev;
    if (SUCCEEDED(coll->Item(i, dev.Put())) && dev) {
      AudioEndpointInfo info = ReadEndpointInfo(dev.ptr);
      if (!info.id.empty()) {
        out.push_back(std::move(info));
      }
    }
  }
  return out;
}

static AudioEndpointInfo GetRoleEndpoint(IMMDeviceEnumerator* enumerator, EDataFlow flow, ERole role) {
  AudioEndpointInfo out;
  if (!enumerator) return out;
  ComScope<IMMDevice> dev;
  if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(flow, role, dev.Put())) && dev) {
    out = ReadEndpointInfo(dev.ptr);
  }
  return out;
}

static RoleTriplet GetRoleTriplet(IMMDeviceEnumerator* enumerator, EDataFlow flow) {
  RoleTriplet triplet;
  triplet.console = GetRoleEndpoint(enumerator, flow, eConsole);
  triplet.multimedia = GetRoleEndpoint(enumerator, flow, eMultimedia);
  triplet.communications = GetRoleEndpoint(enumerator, flow, eCommunications);
  return triplet;
}

static bool EndpointListContainsId(const std::vector<AudioEndpointInfo>& list, const std::wstring& id) {
  if (id.empty()) return false;
  for (const auto& ep : list) {
    if (EqualsCaseInsensitive(ep.id, id)) return true;
  }
  return false;
}

static AudioEndpointInfo PickBestPhysicalEndpoint(
    const std::vector<AudioEndpointInfo>& list,
    const RoleTriplet& defaults,
    bool preferNonDisplayRender) {
  const AudioEndpointInfo* candidates[3] = { &defaults.console, &defaults.multimedia, &defaults.communications };
  for (const AudioEndpointInfo* c : candidates) {
    if (!c->id.empty() && !c->isVirtual && EndpointListContainsId(list, c->id)) {
      return *c;
    }
  }

  if (preferNonDisplayRender) {
    for (const auto& ep : list) {
      if (!ep.isVirtual && !ep.isDisplayAudio) {
        return ep;
      }
    }
  }

  for (const auto& ep : list) {
    if (!ep.isVirtual) {
      return ep;
    }
  }

  return AudioEndpointInfo{};
}

static AudioEndpointInfo PickPreferredVirtualMic(
    const std::vector<AudioEndpointInfo>& captureList,
    const std::wstring& preferredHint) {
  auto isUsableVirtual = [](const AudioEndpointInfo& ep) {
    return ep.isVirtual && !IsStereoMixName(ep.name);
  };

  if (!preferredHint.empty()) {
    const bool hintTalkSync = ContainsCaseInsensitive(preferredHint, L"talksync");
    const bool hintVbCable =
      ContainsCaseInsensitive(preferredHint, L"vb-audio") ||
      ContainsCaseInsensitive(preferredHint, L"vb-cable") ||
      ContainsCaseInsensitive(preferredHint, L"cable input") ||
      ContainsCaseInsensitive(preferredHint, L"cable in ") ||
      ContainsCaseInsensitive(preferredHint, L"cable output") ||
      ContainsCaseInsensitive(preferredHint, L"virtual cable");

    if (hintTalkSync) {
      for (const auto& ep : captureList) {
        if (isUsableVirtual(ep) && ContainsCaseInsensitive(ep.name, L"talksync")) {
          return ep;
        }
      }
    } else if (hintVbCable) {
      // Match the exact VB-Cable channel variant if multiple cables exist (e.g. CABLE-A / CABLE-B)
      static const wchar_t* kChannels[] = { L"cable-a", L"cable-b", L"cable-c", L"cable-d" };
      for (const wchar_t* ch : kChannels) {
        if (ContainsCaseInsensitive(preferredHint, ch)) {
          for (const auto& ep : captureList) {
            if (isUsableVirtual(ep) && ContainsCaseInsensitive(ep.name, ch)) {
              return ep;
            }
          }
        }
      }
      for (const auto& ep : captureList) {
        if (isUsableVirtual(ep) &&
            (ContainsCaseInsensitive(ep.name, L"vb-audio") || ContainsCaseInsensitive(ep.name, L"cable output"))) {
          return ep;
        }
      }
    }

    for (const auto& ep : captureList) {
      if (isUsableVirtual(ep) && ContainsCaseInsensitive(ep.name, preferredHint)) {
        return ep;
      }
    }
  }

  for (const auto& ep : captureList) {
    if (isUsableVirtual(ep) &&
        ContainsCaseInsensitive(ep.name, L"talksync") &&
        (ContainsCaseInsensitive(ep.name, L"microphone") ||
         ContainsCaseInsensitive(ep.name, L"mic") ||
         ContainsCaseInsensitive(ep.name, L"tx"))) {
      return ep;
    }
  }

  for (const auto& ep : captureList) {
    if (isUsableVirtual(ep) &&
        (ContainsCaseInsensitive(ep.name, L"vb-audio") || ContainsCaseInsensitive(ep.name, L"cable output"))) {
      return ep;
    }
  }

  for (const auto& ep : captureList) {
    if (isUsableVirtual(ep)) {
      return ep;
    }
  }

  return AudioEndpointInfo{};
}

static bool SetSystemDefaultEndpoint(const std::wstring& endpointId, ERole role) {
  if (endpointId.empty()) return false;

  ComScope<IPolicyConfig> policy;
  HRESULT hr = CoCreateInstance(
    kClsidPolicyConfigClient, nullptr, CLSCTX_ALL, kIidPolicyConfig, reinterpret_cast<void**>(policy.Put()));
  if (SUCCEEDED(hr) && policy) {
    return SUCCEEDED(policy->SetDefaultEndpoint(endpointId.c_str(), role));
  }

  ComScope<IPolicyConfigVista> vista;
  hr = CoCreateInstance(
    kClsidPolicyConfigClient, nullptr, CLSCTX_ALL, kIidPolicyConfigVista, reinterpret_cast<void**>(vista.Put()));
  if (SUCCEEDED(hr) && vista) {
    return SUCCEEDED(vista->SetDefaultEndpoint(endpointId.c_str(), role));
  }
  return false;
}

static std::string FormatEndpointJson(const AudioEndpointInfo& ep) {
  return std::string("{\"id\":\"") + EscapeJson(WideToUtf8(ep.id)) +
         "\",\"name\":\"" + EscapeJson(WideToUtf8(ep.name)) +
         "\",\"isVirtual\":" + (ep.isVirtual ? "true" : "false") + "}";
}

struct AudioRoleApplyResult {
  int applied = 0;
  int failed = 0;
  const char* error = nullptr;
};

class AudioDefaultsLock {
 public:
  AudioDefaultsLock() : handle_(CreateMutexW(nullptr, FALSE, L"Local\\TalkSyncAudioDefaults")) {
    if (!handle_) return;
    const DWORD wait = WaitForSingleObject(handle_, INFINITE);
    acquired_ = wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED;
  }
  ~AudioDefaultsLock() {
    if (acquired_) ReleaseMutex(handle_);
    if (handle_) CloseHandle(handle_);
  }
  AudioDefaultsLock(const AudioDefaultsLock&) = delete;
  AudioDefaultsLock& operator=(const AudioDefaultsLock&) = delete;
  bool Acquired() const { return acquired_; }

 private:
  HANDLE handle_;
  bool acquired_ = false;
};

static bool IsParentRunning(HANDLE parent) {
  return !parent || WaitForSingleObject(parent, 0) == WAIT_TIMEOUT;
}

static AudioRoleApplyResult ApplyRoleDefaults(
    const std::wstring roleIds[6], bool restore, const std::wstring& ifCurrent, HANDLE parent = nullptr) {
  AudioDefaultsLock lock;
  if (!lock.Acquired()) return {0, 0, "Failed to lock CoreAudio defaults"};
  if (!IsParentRunning(parent)) return {0, 0, "Parent process exited"};

  ComScope<IMMDeviceEnumerator> enumerator;
  if (FAILED(CoCreateInstance(
        __uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator),
        reinterpret_cast<void**>(enumerator.Put()))) ||
      !enumerator) {
    return {0, 0, "Failed to initialize CoreAudio enumerator"};
  }

  const auto renderList = EnumerateActiveEndpoints(enumerator.ptr, eRender);
  const auto captureList = EnumerateActiveEndpoints(enumerator.ptr, eCapture);
  const ERole roles[3] = { eConsole, eMultimedia, eCommunications };
  std::wstring targetIds[6];
  std::wstring untouchedIds[6];
  bool attemptedWriteInFlow[2]{};
  bool confirmedWrites[6]{};
  AudioRoleApplyResult result;

  // Resolve all requested changes before writing any defaults.
  for (int i = 0; i < 6; ++i) {
    if (roleIds[i].empty() || roleIds[i] == L"-") continue;
    const EDataFlow flow = i < 3 ? eRender : eCapture;
    const auto& list = i < 3 ? renderList : captureList;
    if (!ifCurrent.empty()) {
      const auto current = GetRoleEndpoint(enumerator.ptr, flow, roles[i % 3]);
      if (current.id.empty()) {
        ++result.failed;
        result.error = "Current endpoint could not be read; audio restoration is pending";
        continue;
      }
      if (EqualsCaseInsensitive(current.id, roleIds[i])) {
        untouchedIds[i] = current.id;
        continue;
      }
      if (!EqualsCaseInsensitive(current.id, ifCurrent)) {
        untouchedIds[i] = current.id;
        // A previous restore may have propagated a sibling role's original endpoint.
        // The same value can also be a user choice, so keep it without dropping the journal.
        const int firstRole = i < 3 ? 0 : 3;
        for (int sibling = firstRole; sibling < firstRole + 3; ++sibling) {
          if (sibling != i && roleIds[sibling] != L"-" &&
              EqualsCaseInsensitive(current.id, roleIds[sibling])) {
            ++result.failed;
            result.error = "Endpoint matches another role's original; audio restoration is pending";
            break;
          }
        }
        continue;
      }
    }

    if (EndpointListContainsId(list, roleIds[i])) {
      targetIds[i] = roleIds[i];
    } else {
      // Keep the saved ID pending until the original endpoint is available again.
      ++result.failed;
      result.error = restore
        ? "Original endpoint is unavailable; audio restoration is pending"
        : "Requested endpoint is unavailable";
    }
  }
  if (result.failed) return result;

  for (int i = 0; i < 6; ++i) {
    if (targetIds[i].empty()) continue;
    if (!IsParentRunning(parent)) {
      result.error = "Parent process exited";
      return result;
    }
    const EDataFlow flow = i < 3 ? eRender : eCapture;
    const ERole role = roles[i % 3];
    const auto current = GetRoleEndpoint(enumerator.ptr, flow, role);
    if (EqualsCaseInsensitive(current.id, targetIds[i])) continue;
    if (!ifCurrent.empty()) {
      if (current.id.empty()) {
        targetIds[i].clear();
        ++result.failed;
        continue;
      }
      if (!EqualsCaseInsensitive(current.id, ifCurrent)) {
        // CoreAudio can propagate a write to another role of the same flow.
        // Repair a propagated value we wrote ourselves. Leave unexplained changes in place.
        const int firstRole = i < 3 ? 0 : 3;
        bool matchesWrittenTarget = false;
        for (int earlier = firstRole; earlier < i; ++earlier) {
          matchesWrittenTarget = matchesWrittenTarget ||
            (confirmedWrites[earlier] && EqualsCaseInsensitive(current.id, targetIds[earlier]));
        }
        if (!matchesWrittenTarget) {
          // Keep initially owned roles in final readback even when a concurrent change prevents a write.
          continue;
        }
      }
    }
    attemptedWriteInFlow[i / 3] = true;
    if (!SetSystemDefaultEndpoint(targetIds[i], role)) {
      targetIds[i].clear();
      ++result.failed;
      if (!restore) break;
    } else {
      confirmedWrites[i] = true;
      ++result.applied;
    }
  }

  // Some Windows policies update more than one role in a single API call.
  // Verify the final defaults after all writes, not just an individual HRESULT.
  for (int i = 0; i < 6; ++i) {
    const auto& expected = targetIds[i].empty() && attemptedWriteInFlow[i / 3]
      ? untouchedIds[i] : targetIds[i];
    if (expected.empty()) continue;
    const auto current = GetRoleEndpoint(enumerator.ptr, i < 3 ? eRender : eCapture, roles[i % 3]);
    if (!EqualsCaseInsensitive(current.id, expected)) ++result.failed;
  }
  if (result.failed && !result.error) result.error = "One or more CoreAudio defaults could not be confirmed";
  return result;
}

static int PrintAudioRoleApplyResult(const AudioRoleApplyResult& result) {
  std::cout << "{\"ok\":" << (result.error ? "false" : "true")
            << ",\"applied\":" << result.applied
            << ",\"failed\":" << result.failed;
  if (result.error) std::cout << ",\"error\":\"" << result.error << "\"";
  std::cout << "}\n";
  return result.error ? 1 : 0;
}

static DWORD ParseProcessId(const wchar_t* raw) {
  for (const wchar_t* ch = raw; *ch; ++ch) {
    if (*ch < L'0' || *ch > L'9') return 0;
  }
  wchar_t* end = nullptr;
  const unsigned long pid = std::wcstoul(raw, &end, 10);
  return end != raw && *end == L'\0' && pid && pid != ULONG_MAX ? static_cast<DWORD>(pid) : 0;
}

static bool HasWatchdogCancel(HANDLE input, std::string& pending) {
  DWORD available = 0;
  char buffer[128];
  while (PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr) && available) {
    DWORD bytesRead = 0;
    const DWORD toRead = available < sizeof(buffer) ? available : static_cast<DWORD>(sizeof(buffer));
    if (!ReadFile(input, buffer, toRead, &bytesRead, nullptr) || !bytesRead) break;
    pending.append(buffer, bytesRead);
    size_t newline = std::string::npos;
    while ((newline = pending.find('\n')) != std::string::npos) {
      const std::string line = pending.substr(0, newline);
      if (line == "CANCEL" || line == "CANCEL\r") return true;
      pending.erase(0, newline + 1);
    }
    if (pending.size() > 512) pending.clear();
  }
  return false;
}


int wmain(int argc, wchar_t* argv[]) {
  if (argc < 2) {
    std::cout << "{\"ok\":false,\"error\":\"Usage: --status | --dry-run <inf> | --install <inf> [--allow-test-signed] | --audio-snapshot | --audio-set-defaults | --audio-restore | --audio-watchdog\"}\n";
    return 1;
  }

  std::wstring cmd = argv[1];

  if (cmd == L"--audio-snapshot") {
    std::wstring preferredHint;
    for (int i = 2; i < argc; ++i) {
      if (std::wstring(argv[i]) == L"--preferred-virtual" && i + 1 < argc) {
        preferredHint = argv[++i];
      }
    }

    HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    ComScope<IMMDeviceEnumerator> enumerator;
    HRESULT enumHr = CoCreateInstance(
      __uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator),
      reinterpret_cast<void**>(enumerator.Put()));
    if (FAILED(enumHr) || !enumerator) {
      std::cout << "{\"ok\":false,\"error\":\"MMDeviceEnumerator failed\"}\n";
      if (SUCCEEDED(comHr)) CoUninitialize();
      return 1;
    }

    const auto renderList = EnumerateActiveEndpoints(enumerator.ptr, eRender);
    const auto captureList = EnumerateActiveEndpoints(enumerator.ptr, eCapture);
    const auto renderDefaults = GetRoleTriplet(enumerator.ptr, eRender);
    const auto captureDefaults = GetRoleTriplet(enumerator.ptr, eCapture);
    const auto bestRender = PickBestPhysicalEndpoint(renderList, renderDefaults, true);
    const auto bestCapture = PickBestPhysicalEndpoint(captureList, captureDefaults, false);
    const auto preferredVirtual = PickPreferredVirtualMic(captureList, preferredHint);

    std::cout << "{"
              << "\"ok\":true,"
              << "\"render\":{"
              << "\"console\":" << FormatEndpointJson(renderDefaults.console) << ","
              << "\"multimedia\":" << FormatEndpointJson(renderDefaults.multimedia) << ","
              << "\"communications\":" << FormatEndpointJson(renderDefaults.communications) << "},"
              << "\"capture\":{"
              << "\"console\":" << FormatEndpointJson(captureDefaults.console) << ","
              << "\"multimedia\":" << FormatEndpointJson(captureDefaults.multimedia) << ","
              << "\"communications\":" << FormatEndpointJson(captureDefaults.communications) << "},"
              << "\"bestPhysicalRender\":" << FormatEndpointJson(bestRender) << ","
              << "\"bestPhysicalCapture\":" << FormatEndpointJson(bestCapture) << ","
              << "\"preferredVirtualMic\":" << FormatEndpointJson(preferredVirtual)
              << "}\n";

    enumerator.Reset();
    if (SUCCEEDED(comHr)) CoUninitialize();
    return 0;
  }

  if (cmd == L"--audio-set-defaults" || cmd == L"--audio-restore") {
    const bool restore = cmd == L"--audio-restore";
    const wchar_t* option = restore ? L"--if-current" : L"--parent-pid";
    if ((argc != 8 && argc != 10) || (argc == 10 && std::wstring(argv[8]) != option)) {
      return PrintAudioRoleApplyResult({0, 0, "Expected six endpoint IDs and an optional routing flag"});
    }

    HANDLE parent = nullptr;
    if (!restore && argc == 10) {
      const DWORD parentPid = ParseProcessId(argv[9]);
      parent = parentPid ? OpenProcess(SYNCHRONIZE, FALSE, parentPid) : nullptr;
      if (!parent) return PrintAudioRoleApplyResult({0, 0, "Could not attach to the parent process"});
    }
    const std::wstring ifCurrent = restore && argc == 10 ? argv[9] : L"";
    if (restore && argc == 10 && (ifCurrent.empty() || ifCurrent == L"-")) {
      return PrintAudioRoleApplyResult({0, 0, "Missing current endpoint ID for conditional restoration"});
    }
    const std::wstring roleIds[6] = { argv[2], argv[3], argv[4], argv[5], argv[6], argv[7] };
    const HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const auto result = SUCCEEDED(comHr)
      ? ApplyRoleDefaults(roleIds, restore, ifCurrent, parent)
      : AudioRoleApplyResult{0, 0, "Failed to initialize CoreAudio COM"};
    if (SUCCEEDED(comHr)) CoUninitialize();
    if (parent) CloseHandle(parent);
    return PrintAudioRoleApplyResult(result);
  }

  if (cmd == L"--audio-watchdog") {
    if ((argc != 9 && argc != 11) || (argc == 11 && std::wstring(argv[9]) != L"--if-current")) return 1;
    const std::wstring ifCurrent = argc == 11 ? argv[10] : L"";
    if (argc == 11 && (ifCurrent.empty() || ifCurrent == L"-")) return 1;
    const std::wstring roleIds[6] = { argv[3], argv[4], argv[5], argv[6], argv[7], argv[8] };

    const DWORD parentPid = ParseProcessId(argv[2]);
    const HANDLE parent = parentPid ? OpenProcess(SYNCHRONIZE, FALSE, parentPid) : nullptr;
    if (!parent) return 1;
    const HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    if (!input || input == INVALID_HANDLE_VALUE || GetFileType(input) != FILE_TYPE_PIPE || !IsParentRunning(parent)) {
      CloseHandle(parent);
      return 1;
    }

    const HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(comHr)) {
      CloseHandle(parent);
      return 1;
    }

    // The host must wait for this handshake before spawning the switching command.
    std::cout << "READY\n" << std::flush;
    std::string pending;
    DWORD wait = WAIT_TIMEOUT;
    bool canceled = false;
    do {
      canceled = HasWatchdogCancel(input, pending);
      if (!canceled) wait = WaitForSingleObject(parent, 50);
    } while (!canceled && wait == WAIT_TIMEOUT);

    // A buffered explicit cancellation wins over parent termination. Pipe EOF alone never cancels.
    canceled = canceled || HasWatchdogCancel(input, pending);
    if (!canceled && wait == WAIT_OBJECT_0) {
      const auto result = ApplyRoleDefaults(roleIds, true, ifCurrent);
      CoUninitialize();
      CloseHandle(parent);
      return PrintAudioRoleApplyResult(result);
    }

    CoUninitialize();
    CloseHandle(parent);
    return canceled ? 0 : 1;
  }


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

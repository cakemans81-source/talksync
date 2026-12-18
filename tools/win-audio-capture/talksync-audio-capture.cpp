#include "volume-policy.h"
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#define WINVER 0x0A00
#define _WIN32_WINNT 0x0A00
#define NTDDI_VERSION 0x0A00000A

#include <windows.h>
#include <objbase.h>
#include <mmdeviceapi.h>
#include <mmreg.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <audiopolicy.h>
#include <endpointvolume.h>
#include <ks.h>
#include <ksmedia.h>
#pragma comment(lib, "ksuser.lib")
#include <tlhelp32.h>
#include <avrt.h>
#include <fcntl.h>
#include <io.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <set>
#include <string>
#include <vector>

#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "mmdevapi.lib")
#pragma comment(lib, "avrt.lib")
#pragma comment(lib, "user32.lib")

namespace {

template <typename T>
struct ComPtr {
    T* ptr = nullptr;
    ComPtr() = default;
    ~ComPtr() { Reset(); }
    ComPtr(const ComPtr&) = delete;
    ComPtr& operator=(const ComPtr&) = delete;
    ComPtr(ComPtr&& other) noexcept : ptr(other.ptr) { other.ptr = nullptr; }
    ComPtr& operator=(ComPtr&& other) noexcept {
        if (this != &other) {
            Reset();
            ptr = other.ptr;
            other.ptr = nullptr;
        }
        return *this;
    }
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

std::string WideToUtf8(const std::wstring& w) {
    if (w.empty()) return {};
    int len = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    if (len <= 0) return {};
    std::string out(static_cast<size_t>(len), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), &out[0], len, nullptr, nullptr);
    return out;
}

std::string ToLowerAscii(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

std::string JsonEscape(const std::string& input) {
    std::string out;
    out.reserve(input.size() + 8);
    for (unsigned char c : input) {
        switch (c) {
            case '"': out += "\\\""; break;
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

struct ProcEntry {
    DWORD pid = 0;
    DWORD parentPid = 0;
    std::string exeName;
};

std::map<DWORD, ProcEntry> SnapshotProcesses() {
    std::map<DWORD, ProcEntry> table;
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return table;

    PROCESSENTRY32W pe = {};
    pe.dwSize = sizeof(pe);
    if (Process32FirstW(snap, &pe)) {
        do {
            ProcEntry entry;
            entry.pid = pe.th32ProcessID;
            entry.parentPid = pe.th32ParentProcessID;
            entry.exeName = WideToUtf8(pe.szExeFile);
            table[entry.pid] = std::move(entry);
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    return table;
}

bool IsDescendantOf(DWORD pid, DWORD ancestorPid, const std::map<DWORD, ProcEntry>& table) {
    if (ancestorPid == 0 || pid == 0) return false;
    DWORD cur = pid;
    for (int depth = 0; depth < 32; ++depth) {
        if (cur == ancestorPid) return true;
        auto it = table.find(cur);
        if (it == table.end() || it->second.parentPid == 0 || it->second.parentPid == cur) break;
        cur = it->second.parentPid;
    }
    return false;
}

bool IsIgnoredSystemExe(const std::string& exeName);

bool IsEmbeddedChildRuntimeExe(const std::string& exeName) {
    static const char* kEmbedded[] = {
        "msedgewebview2.exe",
        "wechatappex.exe",
        "wechatplayer.exe",
        "wechatutility.exe",
        "weixinappex.exe",
        "zoomwebviewhost.exe",
        "cefsharp.browsersubprocess.exe",
    };
    std::string low = ToLowerAscii(exeName);
    for (const char* item : kEmbedded) {
        if (low == item) return true;
    }
    return false;
}

DWORD ResolveRootAppPid(DWORD pid, const std::map<DWORD, ProcEntry>& table) {
    auto it = table.find(pid);
    if (it == table.end()) return pid;
    DWORD cur = pid;
    for (int depth = 0; depth < 16; ++depth) {
        auto curIt = table.find(cur);
        if (curIt == table.end()) break;
        std::string curExe = ToLowerAscii(curIt->second.exeName);
        DWORD parent = curIt->second.parentPid;
        if (parent == 0 || parent == cur) break;
        auto parentIt = table.find(parent);
        if (parentIt == table.end()) break;
        std::string parentExe = ToLowerAscii(parentIt->second.exeName);
        if (IsIgnoredSystemExe(parentExe)) break;
        if (parentExe != curExe && !IsEmbeddedChildRuntimeExe(curExe)) break;
        cur = parent;
    }
    return cur;
}

bool IsIgnoredSystemExe(const std::string& exeName) {
    static const char* kIgnored[] = {
        "textinputhost.exe",
        "applicationframehost.exe",
        "searchhost.exe",
        "shellexperiencehost.exe",
        "startmenuexperiencehost.exe",
        "systemsettings.exe",
        "lockapp.exe",
        "svchost.exe",
        "explorer.exe",
        "taskmgr.exe",
        "system",
        "idle",
    };
    std::string low = ToLowerAscii(exeName);
    for (const char* item : kIgnored) {
        if (low == item) return true;
    }
    return false;
}

unsigned long long ProcessCreationTime(DWORD pid) {
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid);
    if (!h) return 0;
    FILETIME created{}, exited{}, kernel{}, user{};
    bool ok = GetProcessTimes(h, &created, &exited, &kernel, &user) && WaitForSingleObject(h, 0) == WAIT_TIMEOUT;
    CloseHandle(h);
    return ok ? (static_cast<unsigned long long>(created.dwHighDateTime) << 32) | created.dwLowDateTime : 0;
}

struct TargetAppInfo {
    DWORD pid = 0;
    std::string name;
    std::string title;
    bool hasActiveAudio = false;
};

struct EnumWindowsCtx {
    const std::map<DWORD, ProcEntry>* procs = nullptr;
    const std::set<DWORD>* excludedPids = nullptr;
    std::map<DWORD, TargetAppInfo>* apps = nullptr;
};

BOOL CALLBACK EnumWindowsProc(HWND hwnd, LPARAM lParam) {
    auto* ctx = reinterpret_cast<EnumWindowsCtx*>(lParam);
    if (!IsWindowVisible(hwnd)) return TRUE;

    LONG_PTR exStyle = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    if ((exStyle & WS_EX_TOOLWINDOW) != 0) return TRUE;

    int titleLen = GetWindowTextLengthW(hwnd);
    if (titleLen <= 0) return TRUE;

    std::wstring titleW(static_cast<size_t>(titleLen) + 1, L'\0');
    int copied = GetWindowTextW(hwnd, &titleW[0], titleLen + 1);
    if (copied <= 0) return TRUE;
    titleW.resize(static_cast<size_t>(copied));

    DWORD rawPid = 0;
    GetWindowThreadProcessId(hwnd, &rawPid);
    if (rawPid == 0 || ctx->excludedPids->count(rawPid)) return TRUE;

    DWORD rootPid = ResolveRootAppPid(rawPid, *ctx->procs);
    if (ctx->excludedPids->count(rootPid)) return TRUE;

    auto procIt = ctx->procs->find(rootPid);
    std::string exeName = procIt != ctx->procs->end() ? procIt->second.exeName : "unknown.exe";
    if (IsIgnoredSystemExe(exeName)) return TRUE;

    std::string titleUtf8 = WideToUtf8(titleW);
    if (titleUtf8.empty()) return TRUE;

    auto existing = ctx->apps->find(rootPid);
    if (existing == ctx->apps->end()) {
        TargetAppInfo info;
        info.pid = rootPid;
        info.name = exeName;
        info.title = titleUtf8;
        (*ctx->apps)[rootPid] = std::move(info);
    } else if (titleUtf8.size() > existing->second.title.size()) {
        existing->second.title = titleUtf8;
    }

    return TRUE;
}

struct RenderEndpointDevice {
    std::wstring id;
    ComPtr<IMMDevice> device;
};

std::vector<RenderEndpointDevice> CollectActiveRenderDevices(IMMDeviceEnumerator* enumerator) {
    std::vector<RenderEndpointDevice> devices;
    if (!enumerator) return devices;

    auto appendUniqueDevice = [&](IMMDevice* rawDev) {
        if (!rawDev) return;
        std::wstring devId;
        LPWSTR rawId = nullptr;
        if (SUCCEEDED(rawDev->GetId(&rawId)) && rawId != nullptr) {
            devId = rawId;
            CoTaskMemFree(rawId);
        }
        for (const auto& existing : devices) {
            if (!devId.empty() && existing.id == devId) return;
        }
        RenderEndpointDevice entry;
        entry.id = std::move(devId);
        rawDev->AddRef();
        entry.device.ptr = rawDev;
        devices.push_back(std::move(entry));
    };

    ComPtr<IMMDeviceCollection> coll;
    if (SUCCEEDED(enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, coll.Put())) && coll) {
        UINT count = 0;
        if (SUCCEEDED(coll->GetCount(&count))) {
            for (UINT i = 0; i < count; ++i) {
                ComPtr<IMMDevice> dev;
                if (SUCCEEDED(coll->Item(i, dev.Put())) && dev) {
                    appendUniqueDevice(dev.ptr);
                }
            }
        }
    }

    if (devices.empty()) {
        const ERole roles[] = { eMultimedia, eCommunications };
        for (ERole role : roles) {
            ComPtr<IMMDevice> dev;
            if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(eRender, role, dev.Put())) && dev) {
                appendUniqueDevice(dev.ptr);
            }
        }
    }

    return devices;
}

void MarkActiveAudioSessions(
    const std::map<DWORD, ProcEntry>& procs,
    const std::set<DWORD>& excludedPids,
    std::map<DWORD, TargetAppInfo>& apps
) {
    ComPtr<IMMDeviceEnumerator> enumerator;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(enumerator.Put())))) {
        return;
    }

    auto devices = CollectActiveRenderDevices(enumerator.ptr);
    for (const auto& ep : devices) {
        ComPtr<IAudioSessionManager2> mgr;
        if (FAILED(ep.device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(mgr.Put())))) continue;

        ComPtr<IAudioSessionEnumerator> sessionEnum;
        if (FAILED(mgr->GetSessionEnumerator(sessionEnum.Put()))) continue;

        int count = 0;
        if (FAILED(sessionEnum->GetCount(&count))) continue;

        for (int i = 0; i < count; ++i) {
            ComPtr<IAudioSessionControl> ctrl;
            if (FAILED(sessionEnum->GetSession(i, ctrl.Put()))) continue;

            ComPtr<IAudioSessionControl2> ctrl2;
            if (FAILED(ctrl->QueryInterface(__uuidof(IAudioSessionControl2), reinterpret_cast<void**>(ctrl2.Put())))) continue;

            DWORD sessionPid = 0;
            if (FAILED(ctrl2->GetProcessId(&sessionPid)) || sessionPid == 0) continue;
            if (excludedPids.count(sessionPid)) continue;

            AudioSessionState state = AudioSessionStateInactive;
            if (FAILED(ctrl->GetState(&state))) continue;
            if (state != AudioSessionStateActive) continue;

            DWORD rootPid = ResolveRootAppPid(sessionPid, procs);
            if (excludedPids.count(rootPid)) continue;

            auto procIt = procs.find(rootPid);
            std::string exeName = procIt != procs.end() ? procIt->second.exeName : "unknown.exe";
            if (IsIgnoredSystemExe(exeName)) continue;

            auto it = apps.find(rootPid);
            if (it == apps.end()) {
                TargetAppInfo info;
                info.pid = rootPid;
                info.name = exeName;
                info.title = exeName;
                info.hasActiveAudio = true;
                apps[rootPid] = std::move(info);
            } else {
                it->second.hasActiveAudio = true;
            }
        }
    }
}

int RunListMode(DWORD excludePid) {
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);

    auto procs = SnapshotProcesses();
    std::set<DWORD> excludedPids;
    excludedPids.insert(GetCurrentProcessId());
    if (excludePid != 0) {
        excludedPids.insert(excludePid);
        for (const auto& kv : procs) {
            if (IsDescendantOf(kv.first, excludePid, procs)) {
                excludedPids.insert(kv.first);
            }
        }
    }

    std::map<DWORD, TargetAppInfo> apps;
    EnumWindowsCtx ctx{ &procs, &excludedPids, &apps };
    EnumWindows(EnumWindowsProc, reinterpret_cast<LPARAM>(&ctx));
    MarkActiveAudioSessions(procs, excludedPids, apps);

    std::vector<TargetAppInfo> list;
    list.reserve(apps.size());
    for (auto& kv : apps) {
        if (ProcessCreationTime(kv.second.pid) != 0) list.push_back(std::move(kv.second));
    }

    std::sort(list.begin(), list.end(), [](const TargetAppInfo& a, const TargetAppInfo& b) {
        if (a.hasActiveAudio != b.hasActiveAudio) return a.hasActiveAudio > b.hasActiveAudio;
        return ToLowerAscii(a.title) < ToLowerAscii(b.title);
    });

    std::printf("[");
    for (size_t i = 0; i < list.size(); ++i) {
        const auto& item = list[i];
        if (i > 0) std::printf(",");
        std::printf(
            "{\"pid\":%lu,\"creationTime\":\"%llu\",\"name\":\"%s\",\"title\":\"%s\",\"hasActiveAudio\":%s}",
            static_cast<unsigned long>(item.pid),
            ProcessCreationTime(item.pid),
            JsonEscape(item.name).c_str(),
            JsonEscape(item.title).c_str(),
            item.hasActiveAudio ? "true" : "false"
        );
    }
    std::printf("]\n");
    std::fflush(stdout);

    CoUninitialize();
    return 0;
}

class ActivateCompletionHandler final : public IActivateAudioInterfaceCompletionHandler, public IAgileObject {
public:
    explicit ActivateCompletionHandler(HANDLE doneEvent) : refCount_(1), doneEvent_(doneEvent) {}

    ULONG STDMETHODCALLTYPE AddRef() override {
        return static_cast<ULONG>(InterlockedIncrement(&refCount_));
    }

    ULONG STDMETHODCALLTYPE Release() override {
        ULONG count = static_cast<ULONG>(InterlockedDecrement(&refCount_));
        if (count == 0) delete this;
        return count;
    }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        if (riid == IID_IUnknown || riid == __uuidof(IActivateAudioInterfaceCompletionHandler)) {
            *ppv = static_cast<IActivateAudioInterfaceCompletionHandler*>(this);
        } else if (riid == __uuidof(IAgileObject)) {
            *ppv = static_cast<IAgileObject*>(this);
        } else {
            return E_NOINTERFACE;
        }
        AddRef();
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation* operation) override {
        if (operation) {
            ComPtr<IUnknown> unk;
            HRESULT hr = operation->GetActivateResult(&activateHr_, unk.Put());
            if (SUCCEEDED(hr) && SUCCEEDED(activateHr_) && unk) {
                activateHr_ = unk->QueryInterface(__uuidof(IAudioClient), reinterpret_cast<void**>(audioClient_.Put()));
            } else if (FAILED(hr)) {
                activateHr_ = hr;
            }
        }
        SetEvent(doneEvent_);
        return S_OK;
    }

    HRESULT GetResult(IAudioClient** outClient) {
        if (FAILED(activateHr_)) return activateHr_;
        if (!audioClient_) return E_FAIL;
        *outClient = audioClient_.ptr;
        audioClient_.ptr->AddRef();
        return S_OK;
    }

private:
    ~ActivateCompletionHandler() = default;
    LONG refCount_;
    HANDLE doneEvent_;
    HRESULT activateHr_ = E_FAIL;
    ComPtr<IAudioClient> audioClient_;
};

HANDLE g_stopEvent = nullptr;
HANDLE g_duckEvent = nullptr;
std::atomic<int> g_duckPercent{ 100 };

BOOL WINAPI ConsoleCtrlHandler(DWORD ctrlType) {
    if (ctrlType == CTRL_C_EVENT || ctrlType == CTRL_BREAK_EVENT || ctrlType == CTRL_CLOSE_EVENT) {
        if (g_stopEvent) SetEvent(g_stopEvent);
        return TRUE;
    }
    return FALSE;
}

DWORD WINAPI StdinWatchThread(LPVOID param) {
    HANDLE stopEvent = static_cast<HANDLE>(param);
    HANDLE hStdin = GetStdHandle(STD_INPUT_HANDLE);
    if (hStdin != INVALID_HANDLE_VALUE && hStdin != nullptr) {
        char buf[128];
        std::string pending;
        DWORD readBytes = 0;
        while (ReadFile(hStdin, buf, sizeof(buf), &readBytes, nullptr) && readBytes > 0) {
            pending.append(buf, buf + readBytes);
            size_t nl = std::string::npos;
            while ((nl = pending.find('\n')) != std::string::npos) {
                std::string line = pending.substr(0, nl);
                pending.erase(0, nl + 1);
                if (!line.empty() && line.back() == '\r') line.pop_back();
                if (line.rfind("VOL ", 0) == 0) {
                    int val = std::atoi(line.c_str() + 4);
                    if (val < 0) val = 0;
                    if (val > 100) val = 100;
                    g_duckPercent.store(val);
                    if (g_duckEvent) SetEvent(g_duckEvent);
                }
            }
            if (pending.size() > 512) pending.clear();
        }
    }
    if (stopEvent) SetEvent(stopEvent);
    return 0;
}

float ComputeEffectiveDuckScale(int percent) {
    if (percent >= 99) return 1.0f;
    if (percent <= 0) return 0.004f; // -48dB virtually silent locally while retaining 32-bit float waveform
    return std::max(0.015f, static_cast<float>(percent) / 100.0f);
}

class SessionVolumeDuckManager {
public:
    void Apply(DWORD targetPid, int duckPercent) {
        if (duckPercent >= 99) {
            if (!saved_.empty()) RestoreAll();
            return;
        }

        auto procs = SnapshotProcesses();
        const DWORD selfPid = GetCurrentProcessId();
        const DWORD targetRootPid = ResolveRootAppPid(targetPid, procs);
        const float scale = ComputeEffectiveDuckScale(duckPercent);

        ComPtr<IMMDeviceEnumerator> enumerator;
        if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(enumerator.Put())))) {
            return;
        }

        auto devices = CollectActiveRenderDevices(enumerator.ptr);
        for (const auto& ep : devices) {
            ComPtr<IAudioSessionManager2> mgr;
            if (FAILED(ep.device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(mgr.Put())))) continue;

            ComPtr<IAudioSessionEnumerator> sessionEnum;
            if (FAILED(mgr->GetSessionEnumerator(sessionEnum.Put()))) continue;

            int count = 0;
            if (FAILED(sessionEnum->GetCount(&count))) continue;

            for (int i = 0; i < count; ++i) {
                ComPtr<IAudioSessionControl> ctrl;
                if (FAILED(sessionEnum->GetSession(i, ctrl.Put()))) continue;

                ComPtr<IAudioSessionControl2> ctrl2;
                if (FAILED(ctrl->QueryInterface(__uuidof(IAudioSessionControl2), reinterpret_cast<void**>(ctrl2.Put())))) continue;

                DWORD sessionPid = 0;
                if (FAILED(ctrl2->GetProcessId(&sessionPid)) || sessionPid == 0 || sessionPid == selfPid) continue;
                const bool matchesTarget =
                    sessionPid == targetPid ||
                    IsDescendantOf(sessionPid, targetPid, procs) ||
                    ResolveRootAppPid(sessionPid, procs) == targetRootPid;
                if (!matchesTarget) continue;

                ComPtr<ISimpleAudioVolume> simpleVol;
                if (FAILED(ctrl->QueryInterface(__uuidof(ISimpleAudioVolume), reinterpret_cast<void**>(simpleVol.Put())))) continue;

                std::wstring instanceKey;
                LPWSTR rawId = nullptr;
                if (SUCCEEDED(ctrl2->GetSessionInstanceIdentifier(&rawId)) && rawId != nullptr) {
                    instanceKey = rawId;
                    CoTaskMemFree(rawId);
                } else {
                    instanceKey = L"pid:" + std::to_wstring(sessionPid);
                }
                const std::wstring key = ep.id + L"|" + instanceKey;

                if (relinquished_.count(key)) continue;
                auto it = saved_.find(key);
                if (it == saved_.end()) {
                    float orig = 0.0f;
                    if (FAILED(simpleVol->GetMasterVolume(&orig))) continue;
                    it = saved_.emplace(key, SavedVolume{orig, orig}).first;
                } else {
                    float current = 0.0f;
                    if (FAILED(simpleVol->GetMasterVolume(&current))) continue;
                    // A user's volume change takes precedence over our ducking.
                    if (!VolumeStillOwned(current, it->second)) {
                        saved_.erase(it);
                        relinquished_.insert(key);
                        continue;
                    }
                }

                float desired = DuckVolume(it->second, scale);
                if (SUCCEEDED(simpleVol->SetMasterVolume(desired, nullptr))) it->second.lastApplied = desired;
            }
        }
    }

    void RestoreAll() {
        if (saved_.empty()) return;

        ComPtr<IMMDeviceEnumerator> enumerator;
        if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(enumerator.Put())))) {
            saved_.clear();
            return;
        }

        auto devices = CollectActiveRenderDevices(enumerator.ptr);
        for (const auto& ep : devices) {
            ComPtr<IAudioSessionManager2> mgr;
            if (FAILED(ep.device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(mgr.Put())))) continue;

            ComPtr<IAudioSessionEnumerator> sessionEnum;
            if (FAILED(mgr->GetSessionEnumerator(sessionEnum.Put()))) continue;

            int count = 0;
            if (FAILED(sessionEnum->GetCount(&count))) continue;

            for (int i = 0; i < count; ++i) {
                ComPtr<IAudioSessionControl> ctrl;
                if (FAILED(sessionEnum->GetSession(i, ctrl.Put()))) continue;

                ComPtr<IAudioSessionControl2> ctrl2;
                if (FAILED(ctrl->QueryInterface(__uuidof(IAudioSessionControl2), reinterpret_cast<void**>(ctrl2.Put())))) continue;

                DWORD sessionPid = 0;
                if (FAILED(ctrl2->GetProcessId(&sessionPid)) || sessionPid == 0) continue;

                std::wstring instanceKey;
                LPWSTR rawId = nullptr;
                if (SUCCEEDED(ctrl2->GetSessionInstanceIdentifier(&rawId)) && rawId != nullptr) {
                    instanceKey = rawId;
                    CoTaskMemFree(rawId);
                } else {
                    instanceKey = L"pid:" + std::to_wstring(sessionPid);
                }
                const std::wstring key = ep.id + L"|" + instanceKey;

                auto it = saved_.find(key);
                if (it == saved_.end()) continue;

                ComPtr<ISimpleAudioVolume> simpleVol;
                if (SUCCEEDED(ctrl->QueryInterface(__uuidof(ISimpleAudioVolume), reinterpret_cast<void**>(simpleVol.Put())))) {
                    float current = 0.0f;
                    if (SUCCEEDED(simpleVol->GetMasterVolume(&current)) &&
                        VolumeStillOwned(current, it->second)) {
                        simpleVol->SetMasterVolume(it->second.original, nullptr);
                    }
                }
            }
        }
        saved_.clear();
    }

private:
    std::map<std::wstring, SavedVolume> saved_;
    std::set<std::wstring> relinquished_;
};

bool IsProcessAlive(DWORD pid) {
    HANDLE hProc = OpenProcess(SYNCHRONIZE, FALSE, pid);
    if (!hProc) {
        DWORD err = GetLastError();
        // ERROR_ACCESS_DENIED means process exists (protected/elevated), still alive
        return err == ERROR_ACCESS_DENIED;
    }
    DWORD waitRes = WaitForSingleObject(hProc, 0);
    CloseHandle(hProc);
    return waitRes == WAIT_TIMEOUT;
}

int16_t FloatToInt16(float sample) {
    float scaled = sample * 32767.0f;
    if (scaled > 32767.0f) return 32767;
    if (scaled < -32768.0f) return -32768;
    return static_cast<int16_t>(std::lrintf(scaled));
}

// Process loopback can return silent packets for Teams communications streams.
// Only use a render endpoint after one-shot consent in Electron. Never fall back
// to the system default or silently change speakers in the middle of a call.
class TeamsOutput {
    ComPtr<IMMDevice> speaker_;
    struct Session {
        ComPtr<IAudioSessionControl> control;
        ComPtr<IAudioMeterInformation> meter;
    };
    using Meters = std::vector<Session>;
    Meters meters_;
    ComPtr<IAudioSessionManager2> speakerSessions_;
    std::set<std::wstring> approvedIds_;
    std::vector<ComPtr<IAudioMeterInformation>> otherMeters_;
    ULONGLONG nextScan_ = 0;
    ULONGLONG quietAfter_ = 0;
    // One short look-ahead catches the start of newly opened playback sessions.
    // Always emit the same number of samples, including silence during overlap.
    std::vector<int16_t> delay_ = std::vector<int16_t>(1600, 0);
    size_t cursor_ = 0;
    ULONGLONG refreshAt_ = 0;
    UINT32 rate_ = 0;
    UINT32 channels_ = 0;
    bool floating_ = false;
    UINT32 phase_ = 0;
    float sum_ = 0;

    static Meters FindMeters(IMMDevice* device, DWORD pid, const std::map<DWORD, ProcEntry>& procs) {
        Meters meters;
        ComPtr<IAudioSessionManager2> manager;
        ComPtr<IAudioSessionEnumerator> sessions;
        int count = 0;
        if (FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr,
                                    reinterpret_cast<void**>(manager.Put()))) ||
            FAILED(manager->GetSessionEnumerator(sessions.Put())) || FAILED(sessions->GetCount(&count))) return meters;
        for (int i = 0; i < count; ++i) {
            ComPtr<IAudioSessionControl> control;
            ComPtr<IAudioSessionControl2> session;
            ComPtr<IAudioMeterInformation> meter;
            DWORD owner = 0;
            AudioSessionState state;
            if (FAILED(sessions->GetSession(i, control.Put())) ||
                FAILED(control->GetState(&state)) || state != AudioSessionStateActive ||
                FAILED(control->QueryInterface(IID_PPV_ARGS(session.Put()))) ||
                session->GetProcessId(&owner) != S_OK || !IsDescendantOf(owner, pid, procs) ||
                FAILED(control->QueryInterface(IID_PPV_ARGS(meter.Put())))) continue;
            meters.push_back({std::move(control), std::move(meter)});
        }
        return meters;
    }

    static std::wstring SessionId(IAudioSessionControl* control) {
        ComPtr<IAudioSessionControl2> session;
        LPWSTR raw = nullptr;
        if (FAILED(control->QueryInterface(IID_PPV_ARGS(session.Put()))) ||
            FAILED(session->GetSessionInstanceIdentifier(&raw)) || !raw) return {};
        std::wstring id(raw);
        CoTaskMemFree(raw);
        return id;
    }

    bool ScanOtherSessions() {
        ComPtr<IAudioSessionEnumerator> sessions;
        int count = 0;
        if (FAILED(speakerSessions_->GetSessionEnumerator(sessions.Put())) ||
            FAILED(sessions->GetCount(&count))) return false;
        otherMeters_.clear();
        for (int i = 0; i < count; ++i) {
            ComPtr<IAudioSessionControl> control;
            ComPtr<IAudioSessionControl2> session;
            ComPtr<IAudioMeterInformation> meter;
            if (FAILED(sessions->GetSession(i, control.Put()))) return false;
            AudioSessionState state;
            if (FAILED(control->GetState(&state))) return false;
            if (state == AudioSessionStateExpired) continue;
            if (approvedIds_.count(SessionId(control.ptr))) continue;
            DWORD owner = 0;
            if (SUCCEEDED(control->QueryInterface(IID_PPV_ARGS(session.Put()))) &&
                session->GetProcessId(&owner) == S_OK && owner == GetCurrentProcessId()) continue;
            if (FAILED(control->QueryInterface(IID_PPV_ARGS(meter.Put())))) {
                if (state == AudioSessionStateActive) return false;
                continue;
            }
            otherMeters_.push_back(std::move(meter));
        }
        return true;
    }

    // The endpoint contains the dub as well as the call. At 0% source volume
    // the subsequent makeup gain can be 250x. Reject mixed audio BEFORE gain.
    bool Overlap() {
        const auto now = GetTickCount64();
        bool blocked = false;
        if (now >= nextScan_) {
            nextScan_ = now + 60;
            blocked = !ScanOtherSessions();
        }
        for (const auto& meter : otherMeters_) {
            float peak = 0;
            if (FAILED(meter.ptr->GetPeakValue(&peak)) || peak > 0.00001f) {
                blocked = true;
                break;
            }
        }
        if (blocked) {
            if (now >= quietAfter_) std::fill(delay_.begin(), delay_.end(), 0);
            quietAfter_ = now + 80;
        }
        return now < quietAfter_;
    }

public:
    bool Open(DWORD pid, ComPtr<IAudioClient>& client) {
        const auto procs = SnapshotProcesses();
        const auto target = procs.find(pid);
        if (target == procs.end()) return false;
        const auto name = ToLowerAscii(target->second.exeName);
        if (name != "ms-teams.exe" && name != "teams.exe" && name != "msteams.exe") return false;
        ComPtr<IMMDeviceEnumerator> enumerator;
        if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                    IID_PPV_ARGS(enumerator.Put())))) return false;
        for (auto& ep : CollectActiveRenderDevices(enumerator.ptr)) {
            auto found = FindMeters(ep.device.ptr, pid, procs);
            if (found.empty()) continue;
            if (speaker_) return false; // Ambiguous active outputs.
            speaker_ = std::move(ep.device);
            meters_ = std::move(found);
        }
        if (!speaker_ || FAILED(speaker_->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                                                   reinterpret_cast<void**>(client.Put())))) return false;
        for (const auto& session : meters_) {
            auto id = SessionId(session.control.ptr);
            if (id.empty()) return false;
            approvedIds_.insert(std::move(id));
        }
        if (FAILED(speaker_->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr,
                                      reinterpret_cast<void**>(speakerSessions_.Put())))) return false;
        WAVEFORMATEX* mix = nullptr;
        if (FAILED(client->GetMixFormat(&mix)) || !mix) return false;
        const bool extended = mix->wFormatTag == WAVE_FORMAT_EXTENSIBLE &&
            mix->cbSize >= sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX);
        const auto* ex = reinterpret_cast<const WAVEFORMATEXTENSIBLE*>(mix);
        floating_ = mix->wBitsPerSample == 32 && (mix->wFormatTag == WAVE_FORMAT_IEEE_FLOAT ||
            (extended && IsEqualGUID(ex->SubFormat, KSDATAFORMAT_SUBTYPE_IEEE_FLOAT)));
        const bool pcm = mix->wBitsPerSample == 16 && (mix->wFormatTag == WAVE_FORMAT_PCM ||
            (extended && IsEqualGUID(ex->SubFormat, KSDATAFORMAT_SUBTYPE_PCM)));
        channels_ = mix->nChannels;
        rate_ = mix->nSamplesPerSec;
        const bool ok = (floating_ || pcm) && channels_ && rate_ >= 8000 &&
            mix->nBlockAlign == channels_ * (mix->wBitsPerSample / 8) &&
            SUCCEEDED(client->Initialize(AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK, 0, 0, mix, nullptr));
        CoTaskMemFree(mix);
        refreshAt_ = GetTickCount64() + 500;
        return ok;
    }

    bool StillActive(DWORD pid, unsigned long long created) {
        const auto now = GetTickCount64();
        if (now < refreshAt_) return true;
        refreshAt_ = now + 500;
        if (ProcessCreationTime(pid) != created) return false;
        // Keep only the original session objects. A new call or another
        // output on the same process must not inherit the previous approval.
        for (const auto& session : meters_) {
            AudioSessionState state;
            if (SUCCEEDED(session.control.ptr->GetState(&state)) && state == AudioSessionStateActive) return true;
        }
        return false;
    }

    // A session meter is a voice gate, not isolation. Never forward the device
    // mix during Teams silence (in particular, our own delayed translation).
    bool Audible() const {
        for (const auto& session : meters_) {
            float peak = 0;
            if (SUCCEEDED(session.meter.ptr->GetPeakValue(&peak)) && peak > 0.00001f) return true;
        }
        return false;
    }

    template<class Convert>
    void Decode(const BYTE* data, UINT32 frames, std::vector<int16_t>& out, Convert convert) {
        const bool overlap = Overlap();
        const bool pass = data && !overlap && Audible();
        out.clear();
        if (!pass) sum_ = 0;
        for (UINT32 i = 0; i < frames; ++i) {
            float mono = 0;
            if (pass) {
                for (UINT32 c = 0; c < channels_; ++c) {
                    const size_t j = static_cast<size_t>(i) * channels_ + c;
                    mono += floating_ ? reinterpret_cast<const float*>(data)[j]
                                      : reinterpret_cast<const int16_t*>(data)[j] / 32768.0f;
                }
                mono /= channels_;
            }
            // Integrate over each 16 kHz output sample, including fractional
            // boundaries for speakers running at 44.1 kHz.
            UINT32 left = 16000;
            while (left) {
                const auto part = std::min(rate_ - phase_, left);
                sum_ += mono * part;
                phase_ += part;
                left -= part;
                if (phase_ == rate_) {
                    out.push_back(delay_[cursor_]);
                    delay_[cursor_] = convert(sum_ / rate_);
                    cursor_ = (cursor_ + 1) % delay_.size();
                    phase_ = 0;
                    sum_ = 0;
                }
            }
        }
    }
};

HRESULT OpenProcessLoopback(DWORD targetPid, HANDLE doneEvent, ComPtr<IAudioClient>& audioClient) {
    AUDIOCLIENT_ACTIVATION_PARAMS activationParams = {};
    activationParams.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    activationParams.ProcessLoopbackParams.TargetProcessId = targetPid;
    activationParams.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;

    PROPVARIANT activateProp = {};
    activateProp.vt = VT_BLOB;
    activateProp.blob.cbSize = sizeof(activationParams);
    activateProp.blob.pBlobData = reinterpret_cast<BYTE*>(&activationParams);

    auto* handler = new ActivateCompletionHandler(doneEvent);
    ComPtr<IActivateAudioInterfaceAsyncOperation> asyncOp;
    HRESULT hr = ActivateAudioInterfaceAsync(
        VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
        __uuidof(IAudioClient),
        &activateProp,
        handler,
        asyncOp.Put()
    );

    if (SUCCEEDED(hr)) {
        DWORD waitRes = WaitForSingleObject(doneEvent, 5000);
        if (waitRes == WAIT_OBJECT_0) {
            hr = handler->GetResult(audioClient.Put());
        } else {
            hr = E_ABORT;
        }
    }
    handler->Release();
    return hr;
}

int RunCaptureMode(DWORD targetPid, unsigned long long expectedCreation, bool teamsOutput) {
    _setmode(_fileno(stdout), _O_BINARY);

    if (targetPid == 0 || expectedCreation == 0 || ProcessCreationTime(targetPid) != expectedCreation) {
        std::fprintf(stderr, "{\"event\":\"error\",\"message\":\"Target process is not running\"}\n");
        std::fflush(stderr);
        return 1;
    }

    HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(hr)) {
        std::fprintf(stderr, "{\"event\":\"error\",\"message\":\"CoInitializeEx failed (0x%08lx)\"}\n", static_cast<unsigned long>(hr));
        std::fflush(stderr);
        return 1;
    }

    HANDLE stopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    HANDLE doneEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    HANDLE sampleReadyEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    HANDLE duckEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!stopEvent || !doneEvent || !sampleReadyEvent || !duckEvent) {
        std::fprintf(stderr, "{\"event\":\"error\",\"message\":\"CreateEvent failed\"}\n");
        std::fflush(stderr);
        if (stopEvent) CloseHandle(stopEvent);
        if (doneEvent) CloseHandle(doneEvent);
        if (sampleReadyEvent) CloseHandle(sampleReadyEvent);
        if (duckEvent) CloseHandle(duckEvent);
        CoUninitialize();
        return 1;
    }

    g_stopEvent = stopEvent;
    g_duckEvent = duckEvent;
    SetConsoleCtrlHandler(ConsoleCtrlHandler, TRUE);
    HANDLE watchThread = CreateThread(nullptr, 0, StdinWatchThread, stopEvent, 0, nullptr);

    ComPtr<IAudioClient> audioClient;
    TeamsOutput teams;
    if (teamsOutput) {
        hr = teams.Open(targetPid, audioClient) ? S_OK : E_FAIL;
    } else {
        hr = OpenProcessLoopback(targetPid, doneEvent, audioClient);
    }

    if (FAILED(hr) || !audioClient) {
        if (teamsOutput) {
            std::fprintf(stderr, "{\"event\":\"teams-output-unavailable\"}\n");
        } else {
            std::fprintf(stderr, "{\"event\":\"error\",\"message\":\"ActivateAudioInterfaceAsync failed (0x%08lx)\"}\n",
                         static_cast<unsigned long>(hr));
        }
        std::fflush(stderr);
        SetEvent(stopEvent);
        if (watchThread) { WaitForSingleObject(watchThread, 500); CloseHandle(watchThread); }
        CloseHandle(stopEvent);
        CloseHandle(doneEvent);
        CloseHandle(sampleReadyEvent);
        CloseHandle(duckEvent);
        CoUninitialize();
        return 1;
    }

    // Format 1 (preferred): 16kHz mono 32-bit IEEE Float (preserves resolution under per-app ducking)
    WAVEFORMATEX float16kFmt = {};
    float16kFmt.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
    float16kFmt.nChannels = 1;
    float16kFmt.nSamplesPerSec = 16000;
    float16kFmt.wBitsPerSample = 32;
    float16kFmt.nBlockAlign = 4;
    float16kFmt.nAvgBytesPerSec = 64000;

    // Format 2 (fallback): 48kHz stereo Float32 -> manual downmix & 3:1 decimation to 16kHz mono PCM16
    WAVEFORMATEX float48Fmt = {};
    float48Fmt.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
    float48Fmt.nChannels = 2;
    float48Fmt.nSamplesPerSec = 48000;
    float48Fmt.wBitsPerSample = 32;
    float48Fmt.nBlockAlign = 8;
    float48Fmt.nAvgBytesPerSec = 384000;

    // Format 3 (last-resort fallback): 16kHz mono PCM16
    WAVEFORMATEX pcm16Fmt = {};
    pcm16Fmt.wFormatTag = WAVE_FORMAT_PCM;
    pcm16Fmt.nChannels = 1;
    pcm16Fmt.nSamplesPerSec = 16000;
    pcm16Fmt.wBitsPerSample = 16;
    pcm16Fmt.nBlockAlign = 2;
    pcm16Fmt.nAvgBytesPerSec = 32000;

    enum class CaptureFmt { Float16k, Float48k, Pcm16k };
    CaptureFmt captureFmt = CaptureFmt::Float16k;

    const DWORD autoConvertFlags =
        AUDCLNT_STREAMFLAGS_LOOPBACK |
        AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    const DWORD rawLoopbackFlags =
        AUDCLNT_STREAMFLAGS_LOOPBACK |
        AUDCLNT_STREAMFLAGS_EVENTCALLBACK;

    if (!teamsOutput) hr = audioClient->Initialize(AUDCLNT_SHAREMODE_SHARED, autoConvertFlags, 200000, 0, &float16kFmt, nullptr);
    if (FAILED(hr)) {
        captureFmt = CaptureFmt::Float48k;
        hr = audioClient->Initialize(AUDCLNT_SHAREMODE_SHARED, autoConvertFlags, 200000, 0, &float48Fmt, nullptr);
        if (FAILED(hr)) {
            hr = audioClient->Initialize(AUDCLNT_SHAREMODE_SHARED, rawLoopbackFlags, 200000, 0, &float48Fmt, nullptr);
        }
        if (FAILED(hr)) {
            captureFmt = CaptureFmt::Pcm16k;
            hr = audioClient->Initialize(AUDCLNT_SHAREMODE_SHARED, autoConvertFlags, 200000, 0, &pcm16Fmt, nullptr);
        }
    }

    if (FAILED(hr)) {
        std::fprintf(
            stderr,
            "{\"event\":\"error\",\"message\":\"IAudioClient::Initialize failed (0x%08lx)\"}\n",
            static_cast<unsigned long>(hr)
        );
        std::fflush(stderr);
        SetEvent(stopEvent);
        if (watchThread) { WaitForSingleObject(watchThread, 500); CloseHandle(watchThread); }
        CloseHandle(stopEvent);
        CloseHandle(doneEvent);
        CloseHandle(sampleReadyEvent);
        CloseHandle(duckEvent);
        CoUninitialize();
        return 1;
    }

    hr = audioClient->SetEventHandle(sampleReadyEvent);
    ComPtr<IAudioCaptureClient> captureClient;
    if (SUCCEEDED(hr)) {
        hr = audioClient->GetService(__uuidof(IAudioCaptureClient), reinterpret_cast<void**>(captureClient.Put()));
    }
    if (SUCCEEDED(hr)) {
        hr = audioClient->Start();
    }

    if (FAILED(hr) || !captureClient) {
        std::fprintf(
            stderr,
            "{\"event\":\"error\",\"message\":\"Failed to start loopback capture (0x%08lx)\"}\n",
            static_cast<unsigned long>(hr)
        );
        std::fflush(stderr);
        SetEvent(stopEvent);
        if (watchThread) { WaitForSingleObject(watchThread, 500); CloseHandle(watchThread); }
        CloseHandle(stopEvent);
        CloseHandle(doneEvent);
        CloseHandle(sampleReadyEvent);
        CloseHandle(duckEvent);
        CoUninitialize();
        return 1;
    }

    DWORD taskIndex = 0;
    HANDLE mmcssHandle = AvSetMmThreadCharacteristicsW(L"Pro Audio", &taskIndex);

    SessionVolumeDuckManager duckManager;
    int initialDuck = g_duckPercent.load();
    if (initialDuck < 99) {
        duckManager.Apply(targetPid, initialDuck);
    }

    std::fprintf(stderr, "{\"event\":\"ready\",\"pid\":%lu}\n", static_cast<unsigned long>(targetPid));
    std::fflush(stderr);

    const std::vector<int16_t> silenceFrame(1600, 0);
    std::vector<int16_t> outBuf;
    float accum48k = 0.0f;
    int accum48kCount = 0;
    float envPeak = 0.0f;
    float smoothedGain = 1.0f;
    int timeoutCount = 0;
    int lastAppliedDuck = initialDuck;
    int duckRefreshCounter = 0;

    auto applyFloatSampleWithMakeup = [&](float rawSample, int duckPercent) -> int16_t {
        if (duckPercent >= 99) {
            smoothedGain = 1.0f;
            return FloatToInt16(rawSample);
        }
        const float scale = ComputeEffectiveDuckScale(duckPercent);
        const float nominalMakeup = 1.0f / scale;
        const float absVal = std::fabs(rawSample);
        if (absVal > envPeak) {
            envPeak = absVal;
        } else {
            envPeak = envPeak * 0.9997f + absVal * 0.0003f;
        }
        float desiredGain = nominalMakeup;
        if (envPeak * nominalMakeup > 0.85f && envPeak > 1e-5f) {
            desiredGain = 0.85f / envPeak;
        }
        const float noiseLow = 0.0003f * scale;
        const float noiseHigh = 0.0012f * scale;
        float floorBlend = 1.0f;
        if (envPeak <= noiseLow) {
            floorBlend = 0.0f;
        } else if (envPeak < noiseHigh && noiseHigh > noiseLow) {
            floorBlend = (envPeak - noiseLow) / (noiseHigh - noiseLow);
        }
        const float targetGain = 1.0f + (desiredGain - 1.0f) * floorBlend;
        smoothedGain = smoothedGain * 0.995f + targetGain * 0.005f;

        const float y = rawSample * smoothedGain;
        const float absY = std::fabs(y);
        if (absY <= 0.85f) {
            return FloatToInt16(y);
        }
        const float limited = 0.85f + 0.15f * std::tanh((absY - 0.85f) / 0.15f);
        return FloatToInt16(y >= 0.0f ? limited : -limited);
    };

    HANDLE waitHandles[3] = { stopEvent, duckEvent, sampleReadyEvent };
    bool running = true;

    while (running) {
        DWORD waitResult = WaitForMultipleObjects(3, waitHandles, FALSE, 100);
        if (waitResult == WAIT_OBJECT_0) {
            break;
        }

        if (teamsOutput && !teams.StillActive(targetPid, expectedCreation)) {
            std::fprintf(stderr, "{\"event\":\"teams-output-unavailable\"}\n");
            std::fflush(stderr);
            break;
        }
        const int desiredDuck = g_duckPercent.load();
        if (waitResult == WAIT_OBJECT_0 + 1 || desiredDuck != lastAppliedDuck) {
            duckManager.Apply(targetPid, desiredDuck);
            lastAppliedDuck = desiredDuck;
            duckRefreshCounter = 0;
            if (waitResult == WAIT_OBJECT_0 + 1) {
                continue;
            }
        }

        duckRefreshCounter += 1;
        if (desiredDuck < 99 && duckRefreshCounter >= 20) {
            duckRefreshCounter = 0;
            duckManager.Apply(targetPid, desiredDuck);
        }

        if (waitResult == WAIT_TIMEOUT) {
            std::fwrite(silenceFrame.data(), sizeof(int16_t), silenceFrame.size(), stdout);
            std::fflush(stdout);
            timeoutCount += 1;
            if (timeoutCount >= 20) {
                timeoutCount = 0;
                if (ProcessCreationTime(targetPid) != expectedCreation) {
                    std::fprintf(stderr, "{\"event\":\"target-exited\",\"pid\":%lu}\n", static_cast<unsigned long>(targetPid));
                    std::fflush(stderr);
                    break;
                }
            }
            continue;
        }

        if (waitResult != WAIT_OBJECT_0 + 2) {
            break;
        }

        timeoutCount = 0;
        UINT32 packetLength = 0;
        while (SUCCEEDED(captureClient->GetNextPacketSize(&packetLength)) && packetLength > 0) {
            BYTE* pData = nullptr;
            UINT32 numFrames = 0;
            DWORD flags = 0;
            hr = captureClient->GetBuffer(&pData, &numFrames, &flags, nullptr, nullptr);
            if (FAILED(hr)) {
                running = false;
                break;
            }

            if (numFrames > 0) {
                const bool silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || pData == nullptr;
                const int activeDuck = g_duckPercent.load();
                if (teamsOutput) {
                    teams.Decode(silent ? nullptr : pData, numFrames, outBuf,
                        [&](float sample) { return applyFloatSampleWithMakeup(sample, activeDuck); });
                    if (!outBuf.empty()) std::fwrite(outBuf.data(), sizeof(int16_t), outBuf.size(), stdout);
                } else if (captureFmt == CaptureFmt::Pcm16k) {
                    if (silent) {
                        outBuf.assign(numFrames, 0);
                        std::fwrite(outBuf.data(), sizeof(int16_t), outBuf.size(), stdout);
                    } else {
                        std::fwrite(pData, sizeof(int16_t), numFrames, stdout);
                    }
                } else if (captureFmt == CaptureFmt::Float16k) {
                    outBuf.clear();
                    outBuf.reserve(numFrames);
                    const float* fData = reinterpret_cast<const float*>(pData);
                    for (UINT32 i = 0; i < numFrames; ++i) {
                        float sample = silent ? 0.0f : fData[i];
                        outBuf.push_back(applyFloatSampleWithMakeup(sample, activeDuck));
                    }
                    if (!outBuf.empty()) {
                        std::fwrite(outBuf.data(), sizeof(int16_t), outBuf.size(), stdout);
                    }
                } else {
                    outBuf.clear();
                    outBuf.reserve(numFrames / 3 + 1);
                    const float* fData = reinterpret_cast<const float*>(pData);
                    for (UINT32 i = 0; i < numFrames; ++i) {
                        float mono = silent ? 0.0f : 0.5f * (fData[i * 2] + fData[i * 2 + 1]);
                        accum48k += mono;
                        accum48kCount += 1;
                        if (accum48kCount == 3) {
                            outBuf.push_back(applyFloatSampleWithMakeup(accum48k / 3.0f, activeDuck));
                            accum48k = 0.0f;
                            accum48kCount = 0;
                        }
                    }
                    if (!outBuf.empty()) {
                        std::fwrite(outBuf.data(), sizeof(int16_t), outBuf.size(), stdout);
                    }
                }
                std::fflush(stdout);
            }

            captureClient->ReleaseBuffer(numFrames);
        }
    }

    duckManager.RestoreAll();
    audioClient->Stop();
    if (mmcssHandle) AvRevertMmThreadCharacteristics(mmcssHandle);
    SetEvent(stopEvent);
    if (watchThread) {
        WaitForSingleObject(watchThread, 500);
        CloseHandle(watchThread);
    }
    CloseHandle(stopEvent);
    CloseHandle(doneEvent);
    CloseHandle(sampleReadyEvent);
    CloseHandle(duckEvent);
    CoUninitialize();
    return 0;
}

} // namespace

int main(int argc, char* argv[]) {
    bool listMode = false;
    bool teamsOutput = false;
    DWORD excludePid = 0;
    DWORD targetPid = 0;
    unsigned long long expectedCreation = 0;

    for (int i = 1; i < argc; ++i) {
        if (std::strcmp(argv[i], "--list") == 0) {
            listMode = true;
        } else if (std::strcmp(argv[i], "--exclude-pid") == 0 && i + 1 < argc) {
            excludePid = static_cast<DWORD>(std::strtoul(argv[++i], nullptr, 10));
        } else if (std::strcmp(argv[i], "--pid") == 0 && i + 1 < argc) {
            targetPid = static_cast<DWORD>(std::strtoul(argv[++i], nullptr, 10));
        } else if (std::strcmp(argv[i], "--creation-time") == 0 && i + 1 < argc) {
            expectedCreation = std::strtoull(argv[++i], nullptr, 10);
        } else if (std::strcmp(argv[i], "--teams-output") == 0) {
            teamsOutput = true;
        } else if (std::strcmp(argv[i], "--duck") == 0 && i + 1 < argc) {
            int val = std::atoi(argv[++i]);
            if (val < 0) val = 0;
            if (val > 100) val = 100;
            g_duckPercent.store(val);
        }
    }

    if (listMode) {
        return RunListMode(excludePid);
    }
    if (targetPid != 0) {
        return RunCaptureMode(targetPid, expectedCreation, teamsOutput);
    }

    std::fprintf(stderr, "Usage:\n  talksync-audio-capture.exe --list [--exclude-pid <pid>]\n  talksync-audio-capture.exe --pid <targetPid>\n");
    return 2;
}

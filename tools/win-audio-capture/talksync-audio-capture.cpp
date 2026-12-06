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

void MarkActiveAudioSessions(
    const std::map<DWORD, ProcEntry>& procs,
    const std::set<DWORD>& excludedPids,
    std::map<DWORD, TargetAppInfo>& apps
) {
    ComPtr<IMMDeviceEnumerator> enumerator;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(enumerator.Put())))) {
        return;
    }

    const ERole roles[] = { eMultimedia, eCommunications };
    for (ERole role : roles) {
        ComPtr<IMMDevice> device;
        if (FAILED(enumerator->GetDefaultAudioEndpoint(eRender, role, device.Put()))) continue;

        ComPtr<IAudioSessionManager2> mgr;
        if (FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(mgr.Put())))) continue;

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
        list.push_back(std::move(kv.second));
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
            "{\"pid\":%lu,\"name\":\"%s\",\"title\":\"%s\",\"hasActiveAudio\":%s}",
            static_cast<unsigned long>(item.pid),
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
        char buf[64];
        DWORD readBytes = 0;
        while (ReadFile(hStdin, buf, sizeof(buf), &readBytes, nullptr) && readBytes > 0) {
            // Drain stdin until parent closes pipe
        }
    }
    if (stopEvent) SetEvent(stopEvent);
    return 0;
}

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

int RunCaptureMode(DWORD targetPid) {
    _setmode(_fileno(stdout), _O_BINARY);

    if (targetPid == 0 || !IsProcessAlive(targetPid)) {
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
    if (!stopEvent || !doneEvent || !sampleReadyEvent) {
        std::fprintf(stderr, "{\"event\":\"error\",\"message\":\"CreateEvent failed\"}\n");
        std::fflush(stderr);
        if (stopEvent) CloseHandle(stopEvent);
        if (doneEvent) CloseHandle(doneEvent);
        if (sampleReadyEvent) CloseHandle(sampleReadyEvent);
        CoUninitialize();
        return 1;
    }

    g_stopEvent = stopEvent;
    SetConsoleCtrlHandler(ConsoleCtrlHandler, TRUE);
    HANDLE watchThread = CreateThread(nullptr, 0, StdinWatchThread, stopEvent, 0, nullptr);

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
    hr = ActivateAudioInterfaceAsync(
        VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
        __uuidof(IAudioClient),
        &activateProp,
        handler,
        asyncOp.Put()
    );

    ComPtr<IAudioClient> audioClient;
    if (SUCCEEDED(hr)) {
        DWORD waitRes = WaitForSingleObject(doneEvent, 5000);
        if (waitRes == WAIT_OBJECT_0) {
            hr = handler->GetResult(audioClient.Put());
        } else {
            hr = E_ABORT;
        }
    }
    handler->Release();

    if (FAILED(hr) || !audioClient) {
        std::fprintf(
            stderr,
            "{\"event\":\"error\",\"message\":\"ActivateAudioInterfaceAsync failed (0x%08lx)\"}\n",
            static_cast<unsigned long>(hr)
        );
        std::fflush(stderr);
        SetEvent(stopEvent);
        if (watchThread) { WaitForSingleObject(watchThread, 500); CloseHandle(watchThread); }
        CloseHandle(stopEvent);
        CloseHandle(doneEvent);
        CloseHandle(sampleReadyEvent);
        CoUninitialize();
        return 1;
    }

    // Format 1 (preferred): 16kHz mono PCM16 via WASAPI autoconvert
    WAVEFORMATEX pcm16Fmt = {};
    pcm16Fmt.wFormatTag = WAVE_FORMAT_PCM;
    pcm16Fmt.nChannels = 1;
    pcm16Fmt.nSamplesPerSec = 16000;
    pcm16Fmt.wBitsPerSample = 16;
    pcm16Fmt.nBlockAlign = 2;
    pcm16Fmt.nAvgBytesPerSec = 32000;

    // Format 2 (fallback): 48kHz stereo Float32 -> manual downmix & 3:1 decimation to 16kHz mono PCM16
    WAVEFORMATEX float48Fmt = {};
    float48Fmt.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
    float48Fmt.nChannels = 2;
    float48Fmt.nSamplesPerSec = 48000;
    float48Fmt.wBitsPerSample = 32;
    float48Fmt.nBlockAlign = 8;
    float48Fmt.nAvgBytesPerSec = 384000;

    bool usingFloat48 = false;
    const DWORD autoConvertFlags =
        AUDCLNT_STREAMFLAGS_LOOPBACK |
        AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    const DWORD rawLoopbackFlags =
        AUDCLNT_STREAMFLAGS_LOOPBACK |
        AUDCLNT_STREAMFLAGS_EVENTCALLBACK;

    hr = audioClient->Initialize(AUDCLNT_SHAREMODE_SHARED, autoConvertFlags, 200000, 0, &pcm16Fmt, nullptr);
    if (FAILED(hr)) {
        usingFloat48 = true;
        hr = audioClient->Initialize(AUDCLNT_SHAREMODE_SHARED, autoConvertFlags, 200000, 0, &float48Fmt, nullptr);
        if (FAILED(hr)) {
            hr = audioClient->Initialize(AUDCLNT_SHAREMODE_SHARED, rawLoopbackFlags, 200000, 0, &float48Fmt, nullptr);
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
        CoUninitialize();
        return 1;
    }

    DWORD taskIndex = 0;
    HANDLE mmcssHandle = AvSetMmThreadCharacteristicsW(L"Pro Audio", &taskIndex);

    std::fprintf(stderr, "{\"event\":\"ready\",\"pid\":%lu}\n", static_cast<unsigned long>(targetPid));
    std::fflush(stderr);

    const std::vector<int16_t> silenceFrame(1600, 0);
    std::vector<int16_t> outBuf;
    float accum48k = 0.0f;
    int accum48kCount = 0;
    int timeoutCount = 0;

    HANDLE waitHandles[2] = { stopEvent, sampleReadyEvent };
    bool running = true;

    while (running) {
        DWORD waitResult = WaitForMultipleObjects(2, waitHandles, FALSE, 100);
        if (waitResult == WAIT_OBJECT_0) {
            break;
        }

        if (waitResult == WAIT_TIMEOUT) {
            std::fwrite(silenceFrame.data(), sizeof(int16_t), silenceFrame.size(), stdout);
            std::fflush(stdout);
            timeoutCount += 1;
            if (timeoutCount >= 20) {
                timeoutCount = 0;
                if (!IsProcessAlive(targetPid)) {
                    std::fprintf(stderr, "{\"event\":\"target-exited\",\"pid\":%lu}\n", static_cast<unsigned long>(targetPid));
                    std::fflush(stderr);
                    break;
                }
            }
            continue;
        }

        if (waitResult != WAIT_OBJECT_0 + 1) {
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
                if (!usingFloat48) {
                    if (silent) {
                        outBuf.assign(numFrames, 0);
                        std::fwrite(outBuf.data(), sizeof(int16_t), outBuf.size(), stdout);
                    } else {
                        std::fwrite(pData, sizeof(int16_t), numFrames, stdout);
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
                            outBuf.push_back(FloatToInt16(accum48k / 3.0f));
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
    CoUninitialize();
    return 0;
}

} // namespace

int main(int argc, char* argv[]) {
    bool listMode = false;
    DWORD excludePid = 0;
    DWORD targetPid = 0;

    for (int i = 1; i < argc; ++i) {
        if (std::strcmp(argv[i], "--list") == 0) {
            listMode = true;
        } else if (std::strcmp(argv[i], "--exclude-pid") == 0 && i + 1 < argc) {
            excludePid = static_cast<DWORD>(std::strtoul(argv[++i], nullptr, 10));
        } else if (std::strcmp(argv[i], "--pid") == 0 && i + 1 < argc) {
            targetPid = static_cast<DWORD>(std::strtoul(argv[++i], nullptr, 10));
        }
    }

    if (listMode) {
        return RunListMode(excludePid);
    }
    if (targetPid != 0) {
        return RunCaptureMode(targetPid);
    }

    std::fprintf(stderr, "Usage:\n  talksync-audio-capture.exe --list [--exclude-pid <pid>]\n  talksync-audio-capture.exe --pid <targetPid>\n");
    return 2;
}

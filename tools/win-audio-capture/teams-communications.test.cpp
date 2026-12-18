#define NOMINMAX
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <audiopolicy.h>
#include <endpointvolume.h>
#include <initguid.h>
#include <functiondiscoverykeys_devpkey.h>
#include <wrl/client.h>
#include <cmath>
#include <cstdio>
#include <string>
#include <algorithm>
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "uuid.lib")
using Microsoft::WRL::ComPtr;

#define CHECK(expr) do { HRESULT hr_ = (expr); if (FAILED(hr_)) { \
    fprintf(stderr, "fixture line %d HRESULT 0x%08lx\n", __LINE__, hr_); exit(1); } } while (0)
void require(bool ok, const char* why) {
    if (!ok) { fprintf(stderr, "fixture blocked: %s\n", why); exit(2); }
}

std::wstring deviceId(IMMDevice* device) {
    LPWSTR p = nullptr;
    CHECK(device->GetId(&p));
    std::wstring id(p);
    CoTaskMemFree(p);
    return id;
}

// Check both sides before emitting synthetic sound. Never select a default or physical output.
ComPtr<IMMDevice> isolatedDevice(IMMDeviceEnumerator* enumerator, EDataFlow flow, DWORD peer, bool checkSibling = false) {
    ComPtr<IMMDeviceCollection> devices;
    CHECK(enumerator->EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE, &devices));
    UINT n = 0;
    CHECK(devices->GetCount(&n));
    ComPtr<IMMDevice> match;
    for (UINT i = 0; i < n; ++i) {
        ComPtr<IMMDevice> device;
        CHECK(devices->Item(i, &device));
        ComPtr<IPropertyStore> props;
        CHECK(device->OpenPropertyStore(STGM_READ, &props));
        PROPVARIANT value{};
        CHECK(props->GetValue(PKEY_Device_FriendlyName, &value));
        std::wstring name = value.vt == VT_LPWSTR ? value.pwszVal : L"";
        PropVariantClear(&value);
        name.erase(std::remove(name.begin(), name.end(), L' '), name.end());
        const wchar_t* expected = flow == eCapture ? L"CABLE-BOutput(VB-AudioVirtualCableB)" :
            checkSibling ? L"CABLE-BInput(VB-AudioVirtualCableB)" : L"CABLE-BIn16ch(VB-AudioVirtualCableB)";
        if (name != expected) continue;
        require(!match, "ambiguous CABLE-B endpoint");
        match = device;
    }
    require(match.Get() != nullptr, "CABLE-B not available");
    // The sibling is checked for competing sessions only. We never render to it.
    if (!checkSibling) for (auto role : {eConsole, eMultimedia, eCommunications}) {
        ComPtr<IMMDevice> current;
        HRESULT hr = enumerator->GetDefaultAudioEndpoint(flow, role, &current);
        if (hr == HRESULT_FROM_WIN32(ERROR_NOT_FOUND)) continue;
        CHECK(hr);
        require(deviceId(current.Get()) != deviceId(match.Get()), "CABLE-B is a default device");
    }
    ComPtr<IAudioSessionManager2> manager;
    CHECK(match->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, (void**)manager.GetAddressOf()));
    ComPtr<IAudioSessionEnumerator> sessions;
    CHECK(manager->GetSessionEnumerator(&sessions));
    int count = 0;
    CHECK(sessions->GetCount(&count));
    for (int i = 0; i < count; ++i) {
        ComPtr<IAudioSessionControl> session;
        CHECK(sessions->GetSession(i, &session));
        AudioSessionState state;
        CHECK(session->GetState(&state));
        if (state != AudioSessionStateActive) continue;
        ComPtr<IAudioSessionControl2> details;
        CHECK(session.As(&details));
        DWORD pid = 0;
        CHECK(details->GetProcessId(&pid));
        require(flow == eRender && pid != 0 && pid == peer, "CABLE-B in use");
    }
    return match;
}

int main(int argc, char** argv) {
    CHECK(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
    DWORD peer = argc == 2 ? strtoul(argv[1], nullptr, 10) : 0;
    ComPtr<IMMDeviceEnumerator> devices;
    CHECK(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&devices)));
    isolatedDevice(devices.Get(), eCapture, 0);
    isolatedDevice(devices.Get(), eRender, 0, true);
    auto device = isolatedDevice(devices.Get(), eRender, peer);
    ComPtr<IAudioClient2> client;
    CHECK(device->Activate(__uuidof(IAudioClient2), CLSCTX_ALL, nullptr, (void**)client.GetAddressOf()));
    AudioClientProperties properties{};
    properties.cbSize = sizeof(properties);
    properties.eCategory = peer ? AudioCategory_Other : AudioCategory_Communications;
    CHECK(client->SetClientProperties(&properties));
    WAVEFORMATEX fmt{ WAVE_FORMAT_IEEE_FLOAT, 2, 48000, 384000, 8, 32, 0 };
    // Keep --duck 0 changes confined to the temporary fixture sessions.
    CHECK(client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_NOPERSIST | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 500000, 0, &fmt, nullptr));
    ComPtr<IAudioRenderClient> writer;
    CHECK(client->GetService(IID_PPV_ARGS(&writer)));
    ComPtr<IAudioMeterInformation> meter;
    bool confirm = false;
    UINT32 size;
    CHECK(client->GetBufferSize(&size));
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    bool silent = peer != 0;
    int sample = 0;
    for (int tick = 0; tick < 6000; ++tick) {
        DWORD pending = 0;
        if (!PeekNamedPipe(input, nullptr, 0, nullptr, &pending, nullptr)) break;
        if (pending) {
            char cmd; DWORD read;
            if (!ReadFile(input, &cmd, 1, &read, nullptr) || !read) break;
            silent = cmd != '1';
            confirm = true;
        }
        UINT32 used;
        CHECK(client->GetCurrentPadding(&used));
        if (size > used) {
            BYTE* data;
            CHECK(writer->GetBuffer(size - used, &data));
            auto f = reinterpret_cast<float*>(data);
            for (UINT32 i = 0; i < size - used; ++i) {
                float x = 0.12f * sinf(6.2831853f * (peer ? 880 : 440) * sample / 48000);
                f[2*i] = f[2*i+1] = silent ? 0.f : x;
                sample = (sample + 1) % 48000;
            }
            CHECK(writer->ReleaseBuffer(size - used, 0));
        }
        if (!tick) {
            CHECK(client->Start());
            ComPtr<IAudioSessionManager2> manager;
            CHECK(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, (void**)manager.GetAddressOf()));
            ComPtr<IAudioSessionEnumerator> sessions;
            CHECK(manager->GetSessionEnumerator(&sessions));
            int count = 0;
            CHECK(sessions->GetCount(&count));
            for (int i = 0; i < count; ++i) {
                ComPtr<IAudioSessionControl> session;
                CHECK(sessions->GetSession(i, &session));
                ComPtr<IAudioSessionControl2> details;
                CHECK(session.As(&details));
                DWORD pid = 0;
                CHECK(details->GetProcessId(&pid));
                if (pid == GetCurrentProcessId()) { CHECK(session.As(&meter)); break; }
            }
            require(meter.Get() != nullptr, "cannot verify renderer meter");
            puts("READY"); fflush(stdout);
        }
        if (confirm) {
            float peak = 0;
            CHECK(meter->GetPeakValue(&peak));
            if (silent ? peak == 0 : peak > 0.001f) {
                puts(silent ? "SILENT" : "AUDIBLE");
                fflush(stdout);
                confirm = false;
            }
        }
        Sleep(5);
    }
    CHECK(client->Stop());
    return 0;
}

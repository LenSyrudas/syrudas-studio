/*
 * syrudas-appaudio-wavcap — standalone capture diagnostic.
 *
 * Uses the exact same Windows 10 2004+ process-loopback capture path as
 * syrudas-appaudio.exe, but writes 48 kHz float32 stereo PCM straight to a
 * WAV file — no pipe, no host app, no Node. Purpose: isolate the native
 * capture stage on a machine where in-app recordings sound wrong. If the
 * WAV is clean, the native stage is fine and the fault is downstream
 * (app build / browser bridge / encode). If the WAV is bad too, the fault
 * is the machine's audio stack or the capture API itself.
 *
 * Usage:
 *   syrudas-appaudio-wavcap.exe --exe <name.exe> --wav <out.wav> [--seconds N]
 *   syrudas-appaudio-wavcap.exe --pid <processId> --wav <out.wav> [--seconds N]
 *   syrudas-appaudio-wavcap.exe --list
 *
 * Status on stdout: newline-delimited JSON, one level line per captured
 * second so you can see capture is alive. The target must actually be
 * playing audio while this runs.
 */

#define NOMINMAX
#include <Windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <audiopolicy.h>
#include <mmdeviceapi.h>
#include <tlhelp32.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

namespace {

constexpr uint32_t kSampleRate = 48000;
constexpr uint32_t kChannels = 2;

void logJson(const char* type, const std::string& extra = {}) {
    std::printf("{\"type\":\"%s\"%s}\n", type, extra.c_str());
    std::fflush(stdout);
}

std::string jsonEscape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char c : s) {
        switch (c) {
        case '\\': out += "\\\\"; break;
        case '"': out += "\\\""; break;
        default:
            if (static_cast<unsigned char>(c) >= 0x20) out += c;
            break;
        }
    }
    return out;
}

std::string utf8(const std::wstring& wide) {
    if (wide.empty()) return {};
    int len = WideCharToMultiByte(CP_UTF8, 0, wide.c_str(), -1, nullptr, 0, nullptr, nullptr);
    if (len <= 1) return {};
    std::string s(size_t(len - 1), '\0');
    WideCharToMultiByte(CP_UTF8, 0, wide.c_str(), -1, s.data(), len, nullptr, nullptr);
    return s;
}

std::wstring exeBaseName(DWORD pid) {
    HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!proc) return {};
    wchar_t path[MAX_PATH] = {};
    DWORD size = MAX_PATH;
    std::wstring base;
    if (QueryFullProcessImageNameW(proc, 0, path, &size)) {
        base = path;
        size_t slash = base.find_last_of(L"\\/");
        if (slash != std::wstring::npos) base = base.substr(slash + 1);
    }
    CloseHandle(proc);
    return base;
}

struct ComGuard {
    HRESULT hr;
    ComGuard() : hr(CoInitializeEx(nullptr, COINIT_MULTITHREADED)) {}
    ~ComGuard() { if (SUCCEEDED(hr)) CoUninitialize(); }
    bool ok() const { return SUCCEEDED(hr); }
};

template <typename T>
struct ComPtr {
    T* p = nullptr;
    ~ComPtr() { if (p) p->Release(); }
    T** operator&() { return &p; }
    T* operator->() const { return p; }
    operator T*() const { return p; }
    ComPtr() = default;
    ComPtr(const ComPtr&) = delete;
    ComPtr& operator=(const ComPtr&) = delete;
};

DWORD findPidByExe(const std::string& exe) {
    std::string want = exe;
    for (auto& c : want) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return 0;
    PROCESSENTRY32W entry = {};
    entry.dwSize = sizeof(entry);
    DWORD pid = 0;
    if (Process32FirstW(snap, &entry)) {
        do {
            char narrow[MAX_PATH] = {};
            WideCharToMultiByte(CP_UTF8, 0, entry.szExeFile, -1, narrow, MAX_PATH, nullptr, nullptr);
            std::string got = narrow;
            for (auto& c : got) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
            if (got == want) { pid = entry.th32ProcessID; break; }
        } while (Process32NextW(snap, &entry));
    }
    CloseHandle(snap);
    return pid;
}

int listSessions() {
    ComGuard com;
    if (!com.ok()) { std::printf("[]\n"); return 0; }
    ComPtr<IMMDeviceEnumerator> enumerator;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                __uuidof(IMMDeviceEnumerator),
                                reinterpret_cast<void**>(&enumerator.p))) || !enumerator.p) {
        std::printf("[]\n"); return 0;
    }
    ComPtr<IMMDevice> device;
    if (FAILED(enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device.p))) { std::printf("[]\n"); return 0; }
    ComPtr<IAudioSessionManager2> manager;
    if (FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr,
                                reinterpret_cast<void**>(&manager.p)))) { std::printf("[]\n"); return 0; }
    ComPtr<IAudioSessionEnumerator> sessions;
    if (FAILED(manager->GetSessionEnumerator(&sessions.p))) { std::printf("[]\n"); return 0; }
    int count = 0;
    sessions->GetCount(&count);
    std::string out = "[";
    bool first = true;
    for (int i = 0; i < count; i++) {
        ComPtr<IAudioSessionControl> control;
        if (FAILED(sessions->GetSession(i, &control.p)) || !control.p) continue;
        ComPtr<IAudioSessionControl2> control2;
        if (FAILED(control.p->QueryInterface(__uuidof(IAudioSessionControl2),
                                             reinterpret_cast<void**>(&control2.p))) || !control2.p) continue;
        DWORD pid = 0;
        if (FAILED(control2->GetProcessId(&pid)) || pid == 0 || pid == GetCurrentProcessId()) continue;
        AudioSessionState state = AudioSessionStateInactive;
        control2->GetState(&state);
        if (state == AudioSessionStateExpired) continue;
        LPWSTR display = nullptr;
        std::wstring name;
        if (SUCCEEDED(control2->GetDisplayName(&display)) && display && display[0]) name = display;
        if (display) CoTaskMemFree(display);
        std::wstring exe = exeBaseName(pid);
        if (name.empty()) name = exe;
        if (!first) out += ",";
        first = false;
        out += "{\"pid\":" + std::to_string(pid) +
               ",\"name\":\"" + jsonEscape(utf8(name)) + "\"" +
               ",\"exe\":\"" + jsonEscape(utf8(exe)) + "\"" +
               ",\"active\":" + std::string(state == AudioSessionStateActive ? "true" : "false") + "}";
    }
    out += "]\n";
    std::fputs(out.c_str(), stdout);
    std::fflush(stdout);
    return 0;
}

class ActivateHandler : public IActivateAudioInterfaceCompletionHandler {
public:
    ActivateHandler() { event_ = CreateEventW(nullptr, TRUE, FALSE, nullptr); }
    ~ActivateHandler() { if (event_) CloseHandle(event_); }

    STDMETHODIMP QueryInterface(REFIID riid, void** out) override {
        if (riid == __uuidof(IUnknown) || riid == __uuidof(IAgileObject) ||
            riid == __uuidof(IActivateAudioInterfaceCompletionHandler)) {
            *out = this;
            AddRef();
            return S_OK;
        }
        *out = nullptr;
        return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return ++refs_; }
    STDMETHODIMP_(ULONG) Release() override {
        ULONG left = --refs_;
        if (left == 0) delete this;
        return left;
    }
    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation* op) override {
        HRESULT hrActivate = E_FAIL;
        IUnknown* punk = nullptr;
        hr_ = op->GetActivateResult(&hrActivate, &punk);
        if (SUCCEEDED(hr_) && SUCCEEDED(hrActivate) && punk) {
            hr_ = punk->QueryInterface(__uuidof(IAudioClient), reinterpret_cast<void**>(&client_.p));
            punk->Release();
        } else if (SUCCEEDED(hr_)) {
            hr_ = hrActivate;
        }
        SetEvent(event_);
        return S_OK;
    }

    bool wait(DWORD ms) { return WaitForSingleObject(event_, ms) == WAIT_OBJECT_0; }
    HRESULT hr_ = E_PENDING;
    ComPtr<IAudioClient> client_;

private:
    std::atomic<ULONG> refs_{1};
    HANDLE event_ = nullptr;
};

// Minimal 44-byte-header float32 WAV writer; sizes patched on close.
class WavWriter {
public:
    bool open(const char* path) {
        if (fopen_s(&f_, path, "wb") != 0 || !f_) return false;
        uint8_t hdr[44] = {};
        std::memcpy(hdr + 0, "RIFF", 4);
        std::memcpy(hdr + 8, "WAVE", 4);
        std::memcpy(hdr + 12, "fmt ", 4);
        *reinterpret_cast<uint32_t*>(hdr + 16) = 16;
        *reinterpret_cast<uint16_t*>(hdr + 20) = 3; // WAVE_FORMAT_IEEE_FLOAT
        *reinterpret_cast<uint16_t*>(hdr + 22) = static_cast<uint16_t>(kChannels);
        *reinterpret_cast<uint32_t*>(hdr + 24) = kSampleRate;
        *reinterpret_cast<uint32_t*>(hdr + 28) = kSampleRate * kChannels * 4;
        *reinterpret_cast<uint16_t*>(hdr + 32) = static_cast<uint16_t>(kChannels * 4);
        *reinterpret_cast<uint16_t*>(hdr + 34) = 32;
        std::memcpy(hdr + 36, "data", 4);
        return std::fwrite(hdr, 1, 44, f_) == 44;
    }
    bool write(const uint8_t* data, uint32_t bytes) {
        if (bytes == 0) return true;
        if (std::fwrite(data, 1, bytes, f_) != bytes) return false;
        dataBytes_ += bytes;
        return true;
    }
    void close() {
        if (!f_) return;
        std::fseek(f_, 4, SEEK_SET);
        uint32_t riffSize = 36 + dataBytes_;
        std::fwrite(&riffSize, 4, 1, f_);
        std::fseek(f_, 40, SEEK_SET);
        std::fwrite(&dataBytes_, 4, 1, f_);
        std::fclose(f_);
        f_ = nullptr;
    }
    ~WavWriter() { close(); }

private:
    FILE* f_ = nullptr;
    uint32_t dataBytes_ = 0;
};

int capture(DWORD pid, const char* wavPath, int seconds) {
    ComGuard com;
    if (!com.ok()) { logJson("error", ",\"message\":\"COM init failed\""); return 1; }

    HANDLE process = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) { logJson("error", ",\"message\":\"process not found\""); return 1; }
    if (WaitForSingleObject(process, 0) == WAIT_OBJECT_0) {
        logJson("error", ",\"message\":\"process already exited\"");
        CloseHandle(process);
        return 1;
    }

    AUDIOCLIENT_ACTIVATION_PARAMS activation = {};
    activation.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    activation.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
    activation.ProcessLoopbackParams.TargetProcessId = pid;

    PROPVARIANT activateParams = {};
    activateParams.vt = VT_BLOB;
    activateParams.blob.cbSize = sizeof(activation);
    activateParams.blob.pBlobData = reinterpret_cast<BYTE*>(&activation);

    ActivateHandler* handler = new ActivateHandler();
    ComPtr<IActivateAudioInterfaceAsyncOperation> asyncOp;
    HRESULT hr = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
                                             __uuidof(IAudioClient), &activateParams,
                                             handler, &asyncOp.p);
    if (FAILED(hr) || !handler->wait(10000) || FAILED(handler->hr_) || !handler->client_.p) {
        logJson("error", ",\"message\":\"audio activation failed — needs Windows 10 2004+ and an audio-playing process\"");
        handler->Release();
        CloseHandle(process);
        return 1;
    }
    IAudioClient* client = handler->client_.p;
    handler->client_.p = nullptr;
    handler->Release();

    WAVEFORMATEX format = {};
    format.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
    format.nChannels = WORD(kChannels);
    format.nSamplesPerSec = kSampleRate;
    format.wBitsPerSample = 32;
    format.nBlockAlign = format.nChannels * format.wBitsPerSample / 8;
    format.nAvgBytesPerSec = format.nSamplesPerSec * format.nBlockAlign;

    hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED,
                            AUDCLNT_STREAMFLAGS_LOOPBACK |
                            AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                            AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
                            AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                            200000, 0, &format, nullptr);
    if (FAILED(hr)) {
        logJson("error", ",\"message\":\"audio client init failed\"");
        client->Release();
        CloseHandle(process);
        return 1;
    }

    HANDLE sampleEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    client->SetEventHandle(sampleEvent);
    ComPtr<IAudioCaptureClient> captureClient;
    hr = client->GetService(__uuidof(IAudioCaptureClient), reinterpret_cast<void**>(&captureClient.p));
    if (FAILED(hr)) {
        logJson("error", ",\"message\":\"capture service unavailable\"");
        client->Release();
        CloseHandle(process);
        CloseHandle(sampleEvent);
        return 1;
    }

    WavWriter wav;
    if (!wav.open(wavPath)) {
        logJson("error", ",\"message\":\"cannot open WAV file for writing\"");
        client->Release();
        CloseHandle(process);
        CloseHandle(sampleEvent);
        return 1;
    }

    client->Start();
    logJson("capturing", ",\"sampleRate\":48000,\"channels\":2,\"seconds\":" + std::to_string(seconds));

    const uint64_t targetFrames = static_cast<uint64_t>(seconds) * kSampleRate;
    uint64_t framesWritten = 0;
    uint64_t secFrames = 0;
    uint32_t secIndex = 0;
    float secPeak = 0.0f;
    float totalPeak = 0.0f;
    const uint64_t deadline = GetTickCount64() + static_cast<uint64_t>(seconds) * 4000 + 15000;
    HANDLE waits[2] = { sampleEvent, process };
    std::vector<uint8_t> zeros(1 << 16);
    bool ok = true;
    bool timedOut = false;

    while (ok && framesWritten < targetFrames) {
        if (GetTickCount64() > deadline) { timedOut = true; break; }
        DWORD hit = WaitForMultipleObjects(2, waits, FALSE, 1000);
        if (hit == WAIT_OBJECT_0 + 1) { logJson("ended", ",\"message\":\"process exited\""); break; }
        if (hit != WAIT_OBJECT_0) continue;
        for (;;) {
            BYTE* data = nullptr;
            UINT32 frames = 0;
            DWORD flags = 0;
            hr = captureClient->GetBuffer(&data, &frames, &flags, nullptr, nullptr);
            if (hr == AUDCLNT_S_BUFFER_EMPTY) break;
            if (FAILED(hr)) { ok = false; break; }
            const uint32_t bytes = frames * kChannels * 4;
            if (flags & AUDCLNT_BUFFERFLAGS_SILENT) {
                ok = wav.write(zeros.data(), bytes);
            } else {
                const float* f = reinterpret_cast<const float*>(data);
                const UINT32 n = frames * kChannels;
                for (UINT32 i = 0; i < n; i++) {
                    float a = f[i] < 0 ? -f[i] : f[i];
                    if (a > secPeak) secPeak = a;
                }
                ok = wav.write(data, bytes);
            }
            captureClient->ReleaseBuffer(frames);
            framesWritten += frames;
            secFrames += frames;
            while (secFrames >= kSampleRate) {
                secIndex++;
                std::printf("{\"type\":\"level\",\"sec\":%u,\"peak\":%.3f}\n", secIndex, secPeak);
                std::fflush(stdout);
                if (secPeak > totalPeak) totalPeak = secPeak;
                secPeak = 0.0f;
                secFrames -= kSampleRate;
            }
            if (!ok || framesWritten >= targetFrames) break;
        }
    }

    client->Stop();
    client->Release();
    wav.close();
    CloseHandle(process);
    CloseHandle(sampleEvent);

    if (timedOut && framesWritten == 0) {
        logJson("error", ",\"message\":\"no audio captured — is the target actually playing sound?\"");
        return 1;
    }
    char extra[256];
    std::snprintf(extra, sizeof(extra),
                  ",\"seconds\":%.1f,\"peak\":%.3f,\"wav\":\"%s\"",
                  static_cast<double>(framesWritten) / kSampleRate, totalPeak,
                  jsonEscape(wavPath).c_str());
    logJson("done", extra);
    return 0;
}

} // namespace

int main(int argc, char** argv) {
    DWORD pid = 0;
    std::string exeName;
    std::string wavPath;
    int seconds = 10;
    bool list = false;
    for (int i = 1; i < argc; i++) {
        std::string arg = argv[i];
        if (arg == "--pid" && i + 1 < argc) pid = DWORD(std::strtoul(argv[++i], nullptr, 10));
        else if (arg == "--exe" && i + 1 < argc) exeName = argv[++i];
        else if (arg == "--wav" && i + 1 < argc) wavPath = argv[++i];
        else if (arg == "--seconds" && i + 1 < argc) seconds = std::max(1, std::atoi(argv[++i]));
        else if (arg == "--list") list = true;
    }
    if (list) return listSessions();
    if (!pid && !exeName.empty()) pid = findPidByExe(exeName);
    if (!pid) {
        std::fprintf(stderr, "usage: syrudas-appaudio-wavcap --exe <name.exe>|--pid <id> --wav <out.wav> [--seconds N] | --list\n");
        if (!exeName.empty()) std::fprintf(stderr, "note: no running process named %s\n", exeName.c_str());
        return 2;
    }
    if (wavPath.empty()) {
        std::fprintf(stderr, "error: --wav <out.wav> is required\n");
        return 2;
    }
    return capture(pid, wavPath.c_str(), seconds);
}

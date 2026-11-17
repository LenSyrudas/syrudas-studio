/*
 * syrudas-appaudio — per-application audio capture helper.
 *
 * Captures one process's audio output with the Windows 10 2004+ process
 * loopback API (AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK) and streams
 * 48 kHz float32 stereo PCM to the Syrudas host over a named pipe.
 *
 * Usage:
 *   syrudas-appaudio.exe --pid <processId> --pipe <\\.\pipe\name>
 *   syrudas-appaudio.exe --list
 *
 * --list prints one JSON array of processes with audio sessions and exits.
 *
 * Protocol on stdout: newline-delimited JSON status messages.
 * PCM on the pipe: 16-byte header {"APCM", u32 sampleRate, u32 channels,
 * u32 reserved} then repeated packets of {u32 payloadBytes, float32 PCM}.
 * Payloads are interleaved stereo frames; silent captures are sent as zeros
 * so the receiver's clock never drifts.
 * Control on stdin: the line "stop" (or stdin EOF) shuts the capture down.
 */

#include <Windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <audiopolicy.h>
#include <mmdeviceapi.h>
#include <functiondiscoverykeys_devpkey.h>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <io.h>
#include <map>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr uint32_t kPipeMagic = 0x4D435041u; // "APCM"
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
    bool ok() const { return SUCCEEDED(hr); } // S_FALSE counts: already initialized.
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

// ---------------------------------------------------------------------------
// --list: enumerate processes that currently hold an audio session.
// ---------------------------------------------------------------------------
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

    // One entry per process; first session wins for the display name.
    std::map<DWORD, std::string> names;
    std::map<DWORD, int> states;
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
        states[pid] = state;
        if (names.count(pid)) continue;
        LPWSTR display = nullptr;
        std::wstring name;
        if (SUCCEEDED(control2->GetDisplayName(&display)) && display && display[0]) name = display;
        if (display) CoTaskMemFree(display);
        std::wstring exe = exeBaseName(pid);
        if (name.empty()) name = exe;
        names[pid] = utf8(name) + "|" + utf8(exe);
    }

    std::string out = "[";
    bool first = true;
    for (const auto& [pid, nameExe] : names) {
        size_t bar = nameExe.find('|');
        std::string name = nameExe.substr(0, bar);
        std::string exe = bar == std::string::npos ? "" : nameExe.substr(bar + 1);
        if (!first) out += ",";
        first = false;
        out += "{\"pid\":" + std::to_string(pid) +
               ",\"name\":\"" + jsonEscape(name) + "\"" +
               ",\"exe\":\"" + jsonEscape(exe) + "\"" +
               ",\"active\":" + (states[pid] == AudioSessionStateActive ? "true" : "false") + "}";
    }
    out += "]\n";
    std::fputs(out.c_str(), stdout);
    std::fflush(stdout);
    return 0;
}

// ---------------------------------------------------------------------------
// Pipe writer: the capture loop runs on the audio thread directly — packets
// are at most ~20 ms of PCM, so a blocking WriteFile here is fine.
// ---------------------------------------------------------------------------
class PipeWriter {
public:
    bool open(const std::string& pipeName) {
        pipe_ = CreateNamedPipeA(pipeName.c_str(),
                                 PIPE_ACCESS_OUTBOUND,
                                 PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                                 1, 1 << 16, 1 << 16, 0, nullptr);
        if (pipe_ == INVALID_HANDLE_VALUE) return false;
        logJson("pipe", ",\"message\":\"waiting for host\"");
        if (!ConnectNamedPipe(pipe_, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED) return false;
        const uint32_t header[4] = { kPipeMagic, kSampleRate, kChannels, 0 };
        return writeAll(header, sizeof(header));
    }

    bool writePacket(const uint8_t* data, uint32_t bytes) {
        if (!writeAll(&bytes, sizeof(bytes))) return false;
        return bytes == 0 || writeAll(data, bytes);
    }

    void close() {
        if (pipe_ != INVALID_HANDLE_VALUE) { CloseHandle(pipe_); pipe_ = INVALID_HANDLE_VALUE; }
    }
    ~PipeWriter() { close(); }

private:
    bool writeAll(const void* data, size_t bytes) {
        const uint8_t* p = static_cast<const uint8_t*>(data);
        size_t left = bytes;
        while (left > 0) {
            DWORD written = 0;
            if (!WriteFile(pipe_, p, DWORD(std::min<size_t>(left, 1 << 20)), &written, nullptr)) return false;
            if (written == 0) return false;
            p += written;
            left -= written;
        }
        return true;
    }
    HANDLE pipe_ = INVALID_HANDLE_VALUE;
};

// ---------------------------------------------------------------------------
// Process-loopback activation: async callback → completion event.
// ---------------------------------------------------------------------------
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

int capture(DWORD pid, const std::string& pipeName) {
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
        logJson("error", ",\"message\":\"audio activation failed — is the process playing audio-capable media on Windows 10 2004+?\"");
        handler->Release();
        CloseHandle(process);
        return 1;
    }
    IAudioClient* client = handler->client_.p;
    handler->client_.p = nullptr; // ownership moves to a plain pointer; released below.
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

    PipeWriter pipe;
    if (!pipe.open(pipeName)) {
        logJson("error", ",\"message\":\"pipe connect failed\"");
        client->Release();
        CloseHandle(process);
        CloseHandle(sampleEvent);
        return 1;
    }

    // stdin "stop" / EOF watcher.
    HANDLE stopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    std::atomic<bool> running{true};
    std::thread stopper([stopEvent, &running] {
        std::string line;
        while (running) {
            int c = std::getchar();
            if (c == EOF) break;
            if (c == '\n') {
                if (line == "stop") break;
                line.clear();
            } else line += char(c);
        }
        if (running) SetEvent(stopEvent);
    });

    client->Start();
    logJson("capturing", ",\"sampleRate\":48000,\"channels\":2");

    HANDLE waits[3] = { sampleEvent, process, stopEvent };
    std::vector<uint8_t> zeros(1 << 16);
    bool ok = true;
    while (ok && running) {
        DWORD hit = WaitForMultipleObjects(3, waits, FALSE, 1000);
        if (hit == WAIT_OBJECT_0 + 1) { logJson("ended", ",\"message\":\"process exited\""); break; }
        if (hit == WAIT_OBJECT_0 + 2) break; // stop requested
        if (hit != WAIT_OBJECT_0) continue;  // idle timeout: nothing captured yet
        for (;;) {
            BYTE* data = nullptr;
            UINT32 frames = 0;
            DWORD flags = 0;
            hr = captureClient->GetBuffer(&data, &frames, &flags, nullptr, nullptr);
            if (hr == AUDCLNT_S_BUFFER_EMPTY) break;
            if (FAILED(hr)) { ok = false; break; }
            const uint32_t bytes = frames * kChannels * 4;
            if (flags & AUDCLNT_BUFFERFLAGS_SILENT) {
                ok = pipe.writePacket(zeros.data(), bytes);
            } else {
                ok = pipe.writePacket(data, bytes);
            }
            captureClient->ReleaseBuffer(frames);
            if (!ok) break;
        }
    }

    running = false;
    client->Stop();
    client->Release();
    pipe.close();
    CloseHandle(process);
    CloseHandle(sampleEvent);
    // Wake the stopper thread so the process can exit even mid-getchar.
    if (!stopper.joinable()) return 0;
    HANDLE native = reinterpret_cast<HANDLE>(_get_osfhandle(_fileno(stdin)));
    if (native != INVALID_HANDLE_VALUE) CancelIoEx(native, nullptr);
    stopper.detach();
    CloseHandle(stopEvent);
    logJson("stopped");
    return 0;
}

} // namespace

int main(int argc, char** argv) {
    DWORD pid = 0;
    std::string pipeName;
    bool list = false;
    for (int i = 1; i < argc; i++) {
        std::string arg = argv[i];
        if (arg == "--pid" && i + 1 < argc) pid = DWORD(std::strtoul(argv[++i], nullptr, 10));
        else if (arg == "--pipe" && i + 1 < argc) pipeName = argv[++i];
        else if (arg == "--list") list = true;
    }
    if (list) return listSessions();
    if (!pid || pipeName.empty()) {
        std::fprintf(stderr, "usage: syrudas-appaudio --pid <id> --pipe <name> | --list\n");
        return 2;
    }
    return capture(pid, pipeName);
}

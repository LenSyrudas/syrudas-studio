/*
 * syrudas-gamecap — hook-based game capture helper.
 *
 * Embeds libobs (GPLv2, shipped as separate unmodified OBS binaries in
 * runtime/) purely to run the win-capture "game_capture" source, and streams
 * the captured frames to the Syrudas host over a named pipe. No OBS code is
 * modified.
 *
 * Usage:
 *   syrudas-gamecap.exe --runtime <dir> --pipe <\\.\pipe\name>
 *                       [--exe <basename.exe>] [--title <substring>] [--any]
 *
 * Protocol on stdout: newline-delimited JSON status messages.
 * Frames on the pipe: 32-byte header {"FRAM", u32 width, u32 height,
 * u32 reserved, u64 timestamp, u64 payloadBytes} followed by NV12 payload.
 * Control on stdin: the line "stop" (or stdin EOF) shuts the capture down.
 */

#include <obs.h>

#include <Windows.h>
#include <Psapi.h>
#include <Shlwapi.h>

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr uint32_t kMaxFrameW = 3840;
constexpr uint32_t kMaxFrameH = 2160;

#pragma pack(push, 1)
struct FrameHeader {
    uint32_t magic;     // "FRAM"
    uint32_t width;
    uint32_t height;
    uint32_t reserved;
    uint64_t timestamp;
    uint64_t payloadBytes;
};
#pragma pack(pop)

struct Options {
    std::string runtimeDir; // directory that contains bin/64bit, core/, data/
    std::string pipeName;
    std::string exe;        // basename match, e.g. "game.exe"
    std::string title;      // case-insensitive substring of the window title
    bool anyFullscreen = false;
    // Anti-cheat games (Rocket League / Easy Anti-Cheat, BattlEye) reject the
    // ordinary hook injection; OBS's compatibility hook lets them be captured.
    bool antiCheat = false;
};

void logJson(const char* type, const std::string& extra = {}) {
    std::printf("{\"type\":\"%s\"%s}\n", type, extra.c_str());
    std::fflush(stdout);
}

// Register the OBS Vulkan implicit layers under HKCU so Vulkan games can be
// hooked without administrator rights. OBS's own win-capture registration
// targets HKLM and silently fails when unelevated; the Vulkan loader also
// honors the per-user key. 32-bit games read the WOW6432Node branch.
void registerVulkanLayer(const char* subkey, const std::string& jsonPath) {
    HKEY key = nullptr;
    if (RegCreateKeyExA(HKEY_CURRENT_USER, subkey, 0, nullptr, 0, KEY_SET_VALUE,
                        nullptr, &key, nullptr) != ERROR_SUCCESS) return;
    const DWORD enabled = 0; // 0 = layer enabled
    RegSetValueExA(key, jsonPath.c_str(), 0, REG_DWORD,
                   reinterpret_cast<const BYTE*>(&enabled), sizeof(enabled));
    RegCloseKey(key);
}

void registerVulkanLayers(const std::string& runtimeDir) {
    const std::string data = runtimeDir + "/core/win-capture/data";
    registerVulkanLayer("SOFTWARE\\Khronos\\Vulkan\\ImplicitLayers", data + "/obs-vulkan64.json");
    registerVulkanLayer("SOFTWARE\\WOW6432Node\\Khronos\\Vulkan\\ImplicitLayers", data + "/obs-vulkan32.json");
}

// Route libobs logging to stderr so a slow stdout consumer can never
// back-pressure libobs's internal threads (offsets loader, hook handshake).
void obsLogToStderr(int level, const char* msg, va_list args, void*) {
    std::vfprintf(stderr, msg, args);
    std::fputc('\n', stderr);
    std::fflush(stderr);
    (void)level;
}

std::string jsonEscape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char c : s) {
        switch (c) {
        case '\\': out += "\\\\"; break;
        case '"': out += "\\\""; break;
        default: out += c; break;
        }
    }
    return out;
}

// "title:class:exe" with OBS's escaping (# -> #22, : -> #3A)
std::string encodeObsField(const std::wstring& wide) {
    std::string s;
    int len = WideCharToMultiByte(CP_UTF8, 0, wide.c_str(), -1, nullptr, 0, nullptr, nullptr);
    if (len <= 1) return s;
    s.resize(size_t(len - 1));
    WideCharToMultiByte(CP_UTF8, 0, wide.c_str(), -1, s.data(), len, nullptr, nullptr);
    std::string out;
    out.reserve(s.size());
    for (char c : s) {
        if (c == '#') out += "#22";
        else if (c == ':') out += "#3A";
        else out += c;
    }
    return out;
}

struct WindowMatch {
    std::string obsWindowString;
    std::string title;
    std::string exe;
    HWND hwnd = nullptr;
};

// FindWindowW reads window-manager state directly and never sends window
// messages, so it cannot block on a hung or dying process — unlike
// EnumWindows + GetWindowTextW, which stalled hard during testing.
// The substring fallback below therefore reads titles with
// InternalGetWindowText (user32 export, reads the window's title in-place
// without sending WM_GETTEXT), keeping the whole search message-free.
typedef int(WINAPI* InternalGetWindowTextFn)(HWND, LPWSTR, int);

InternalGetWindowTextFn internalGetWindowText() {
    static auto fn = reinterpret_cast<InternalGetWindowTextFn>(
        reinterpret_cast<void*>(GetProcAddress(GetModuleHandleW(L"user32.dll"), "InternalGetWindowText")));
    return fn;
}

// Fills `out` from a matched window. When `titleOverride` is null the
// window's real title is read (message-free); otherwise the override is
// used (exact-match fast path, where we already know the title).
bool fillWindowMatch(HWND hwnd, const Options& opt, const wchar_t* titleOverride, WindowMatch& out) {
    wchar_t className[256] = {};
    GetClassNameW(hwnd, className, 256);
    wchar_t title[512] = {};
    if (titleOverride) {
        wcscpy_s(title, titleOverride);
    } else if (auto fn = internalGetWindowText()) {
        fn(hwnd, title, 512);
    } else {
        GetWindowTextW(hwnd, title, 512); // no InternalGetWindowText: last resort
    }
    if (!title[0]) {
        // Untitled windows (some borderless games) are matchable only when
        // the exe filter can identify them.
        if (opt.exe.empty()) return false;
    }

    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);

    std::wstring exeBase;
    HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (proc) {
        wchar_t exePath[MAX_PATH] = {};
        DWORD size = MAX_PATH;
        if (QueryFullProcessImageNameW(proc, 0, exePath, &size)) {
            exeBase = exePath;
            size_t slash = exeBase.find_last_of(L"\\/");
            if (slash != std::wstring::npos) exeBase = exeBase.substr(slash + 1);
        }
        CloseHandle(proc);
    }
    if (!opt.exe.empty()) {
        std::string exeUtf8 = encodeObsField(exeBase);
        if (_stricmp(exeUtf8.c_str(), opt.exe.c_str()) != 0) return false;
    }

    out.obsWindowString = encodeObsField(title) + ":" + encodeObsField(className) + ":" + encodeObsField(exeBase);
    out.title = encodeObsField(title);
    out.exe = encodeObsField(exeBase);
    out.hwnd = hwnd;
    return true;
}

// How the live window title may relate to the configured target. Games
// rename their window between windowed, borderless, and fullscreen modes
// (resolution/renderer/profile suffixes appear and disappear), so matching
// accepts every sensible relation. Strongest first: exact title, target
// contains the window title, window title contains the target, then exe.
struct WindowSearch {
    const Options* opt;
    std::wstring needle;
    enum Mode { NeedleInTitle, TitleInNeedle, ExeOnly } mode = NeedleInTitle;
    WindowMatch match;
    bool found = false;
};

BOOL CALLBACK windowEnumProc(HWND hwnd, LPARAM lp) {
    auto* search = reinterpret_cast<WindowSearch*>(lp);
    if (!IsWindowVisible(hwnd)) return TRUE;
    auto fn = internalGetWindowText();
    wchar_t title[512] = {};
    if (fn) fn(hwnd, title, 512);
    else GetWindowTextW(hwnd, title, 512);
    if (search->mode != WindowSearch::ExeOnly) {
        // Title passes need a real title; exe-only passes accept untitled
        // windows (some borderless games present none) and let the exe
        // filter in fillWindowMatch decide.
        if (!title[0]) return TRUE;
        if (search->mode == WindowSearch::NeedleInTitle) {
            if (!StrStrIW(title, search->needle.c_str())) return TRUE;
        } else {
            // The configured title is richer than the live one ("Game - DX11"
            // became "Game"). Require the live title to be a meaningful
            // substring of the target so short generic titles do not grab
            // unrelated windows.
            if (wcslen(title) < 4 || wcslen(title) >= search->needle.size()) return TRUE;
            if (!StrStrIW(search->needle.c_str(), title)) return TRUE;
        }
    }
    if (!fillWindowMatch(hwnd, *search->opt, nullptr, search->match)) return TRUE;
    search->found = true;
    return FALSE;
}

bool findTargetWindow(const Options& opt, WindowMatch& out) {
    if (!opt.title.empty()) {
        int wideLen = MultiByteToWideChar(CP_UTF8, 0, opt.title.c_str(), -1, nullptr, 0);
        if (wideLen > 1) {
            std::wstring wideTitle(size_t(wideLen - 1), L'\0');
            MultiByteToWideChar(CP_UTF8, 0, opt.title.c_str(), -1, wideTitle.data(), wideLen);

            if (HWND hwnd = FindWindowW(nullptr, wideTitle.c_str()))
                return fillWindowMatch(hwnd, opt, wideTitle.c_str(), out);

            WindowSearch contained{&opt, wideTitle, WindowSearch::NeedleInTitle};
            EnumWindows(windowEnumProc, reinterpret_cast<LPARAM>(&contained));
            if (contained.found) {
                out = std::move(contained.match);
                return true;
            }

            // Title drift: the game dropped or added suffixes when it
            // switched display modes. The previously saved title contains
            // the current one.
            WindowSearch drift{&opt, wideTitle, WindowSearch::TitleInNeedle};
            EnumWindows(windowEnumProc, reinterpret_cast<LPARAM>(&drift));
            if (drift.found) {
                out = std::move(drift.match);
                return true;
            }
        }
    }

    // Exe-only pass: robust to any title change. Runs whenever the exe is
    // known — even if a title was configured and simply never matched.
    if (!opt.exe.empty()) {
        WindowSearch byExe{&opt, L"", WindowSearch::ExeOnly};
        EnumWindows(windowEnumProc, reinterpret_cast<LPARAM>(&byExe));
        if (byExe.found) {
            out = std::move(byExe.match);
            return true;
        }
    }
    return false;
}

// ---- Any-fullscreen discovery (focus independent) -------------------------

// ---- Any-fullscreen discovery (focus independent) -------------------------
// OBS's own any_fullscreen mode only ever inspects GetForegroundWindow(), so
// it silently never attaches while another app has focus — chat, a browser,
// or the studio itself. The probe below locates fullscreen game windows by
// geometry regardless of focus (foreground still wins when it qualifies),
// preferring the front window and then Z-order (topmost first).
bool isFullscreenCandidate(HWND hwnd, WindowMatch& out) {
    if (!IsWindowVisible(hwnd)) return false;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (pid == GetCurrentProcessId()) return false;
    wchar_t className[256] = {};
    GetClassNameW(hwnd, className, 256);
    // Desktop/shell chrome only. UWP games (Game Pass / Microsoft Store) run
    // as ApplicationFrameWindow / CoreWindow on ApplicationFrameHost — an
    // earlier denylist here made every Store game invisible to Any-fullscreen.
    if (!_wcsicmp(className, L"Progman") || !_wcsicmp(className, L"WorkerW") ||
        !_wcsicmp(className, L"Shell_TrayWnd"))
        return false;
    DWORD styles = (DWORD)GetWindowLongPtr(hwnd, GWL_STYLE);
    // Same rule as OBS: ignore regular maximized windows.
    if ((styles & WS_MAXIMIZE) != 0 && (styles & WS_BORDER) != 0) return false;
    RECT rect;
    if (!GetWindowRect(hwnd, &rect)) return false;
    HMONITOR monitor = MonitorFromRect(&rect, MONITOR_DEFAULTTONEAREST);
    MONITORINFO mi = {0};
    mi.cbSize = sizeof(mi);
    if (!monitor || !GetMonitorInfo(monitor, &mi)) return false;
    // Games cover a monitor nearly, but not always exactly: exclusive modes
    // and engines leave a few pixels of slack at the edges. Accept a window
    // whose intersection covers at least ~96% of the monitor.
    const long mw = mi.rcMonitor.right - mi.rcMonitor.left;
    const long mh = mi.rcMonitor.bottom - mi.rcMonitor.top;
    const long iw = min(rect.right, mi.rcMonitor.right) - max(rect.left, mi.rcMonitor.left);
    const long ih = min(rect.bottom, mi.rcMonitor.bottom) - max(rect.top, mi.rcMonitor.top);
    if (iw <= 0 || ih <= 0 || (long long)iw * ih * 100 < (long long)mw * mh * 96) return false;
    Options unlabeled;
    if (!fillWindowMatch(hwnd, unlabeled, nullptr, out)) return false;
    // Never capture the studio's own surfaces: the fullscreen program output
    // is the Syrudas window itself. Windows Settings is excluded too — it
    // covers a display almost completely in some layouts.
    std::string exeLower = out.exe;
    for (char& c : exeLower) c = (char)tolower((unsigned char)c);
    if (exeLower == "syrudas.exe" || exeLower == "electron.exe" ||
        exeLower == "syrudas-gamecap.exe" || exeLower == "systemsettings.exe")
        return false;
    return true;
}

struct FullscreenSearch {
    WindowMatch match;
    bool found = false;
};

BOOL CALLBACK fullscreenEnumProc(HWND hwnd, LPARAM lp) {
    auto* search = reinterpret_cast<FullscreenSearch*>(lp);
    WindowMatch candidate;
    if (!isFullscreenCandidate(hwnd, candidate)) return TRUE;
    search->match = std::move(candidate);
    search->found = true;
    return FALSE;
}

bool findFullscreenWindow(WindowMatch& out) {
    // Foreground first keeps the classic behavior while the game is in front,
    // so alt-tabbing never swaps to a random background window.
    HWND foreground = GetForegroundWindow();
    if (foreground && isFullscreenCandidate(foreground, out)) return true;
    FullscreenSearch search;
    EnumWindows(fullscreenEnumProc, reinterpret_cast<LPARAM>(&search));
    if (!search.found) return false;
    out = std::move(search.match);
    return true;
}

// ---- Waiting diagnostics ---------------------------------------------------
// While a capture waits for its target, the host log periodically receives a
// snapshot of the visible large windows (title|exe|class|geometry). "Why
// didn't it match" becomes answerable from the log instead of guesswork —
// window titles and shapes change between game display modes, and the target
// is stored from an earlier session.

struct ScanSearch {
    std::vector<std::string> items;
    int total = 0;
};

BOOL CALLBACK scanEnumProc(HWND hwnd, LPARAM lp) {
    auto* search = reinterpret_cast<ScanSearch*>(lp);
    if (!IsWindowVisible(hwnd)) return TRUE;
    RECT rect;
    if (!GetWindowRect(hwnd, &rect)) return TRUE;
    long w = rect.right - rect.left, h = rect.bottom - rect.top;
    // No size filter here on purpose: exclusive-fullscreen games minimize to
    // tiny off-screen rects the moment another app takes focus, and that
    // blind spot hid the real target from earlier diagnostics.
    if (w <= 0 || h <= 0) return TRUE;
    search->total++;
    if ((int)search->items.size() >= 24) return TRUE;
    auto fn = internalGetWindowText();
    wchar_t title[256] = {};
    if (fn) fn(hwnd, title, 256);
    else GetWindowTextW(hwnd, title, 256);
    wchar_t cls[128] = {};
    GetClassNameW(hwnd, cls, 128);
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    std::string exe;
    HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (proc) {
        wchar_t path[MAX_PATH] = {};
        DWORD size = MAX_PATH;
        if (QueryFullProcessImageNameW(proc, 0, path, &size)) {
            std::wstring base(path);
            size_t slash = base.find_last_of(L"\\/");
            if (slash != std::wstring::npos) base = base.substr(slash + 1);
            exe = encodeObsField(base);
        }
        CloseHandle(proc);
    }
    char geo[80];
    bool iconic = IsIconic(hwnd) != 0;
    std::snprintf(geo, sizeof(geo), "%ldx%ld@%ld,%ld%s", w, h, rect.left, rect.top,
                  iconic ? " MINIMIZED" : "");
    // Rank key: minimized windows (the hidden-game blind spot) lead, then the
    // biggest windows — a game outranks tooling when the message budget cuts.
    char rank = iconic ? '0' : (w >= 900 && h >= 500) ? '1' : '2';
    long long area = (long long)w * h;
    char order[24];
    std::snprintf(order, sizeof(order), "%c%012lld", rank, 999999999999LL - area);
    search->items.push_back(std::string(order) + "[" + encodeObsField(title) + "|" + exe + "|" + encodeObsField(cls) + "|" + geo + "]");
    return TRUE;
}

std::string describeVisibleWindows() {
    ScanSearch search;
    EnumWindows(scanEnumProc, reinterpret_cast<LPARAM>(&search));
    std::sort(search.items.begin(), search.items.end());
    std::string out = "windows(" + std::to_string(search.total) + "):";
    for (const auto& item : search.items) {
        if (out.size() > 1150) break;
        out += " " + item.substr(13);
    }
    return out;
}

class PipeFrames {
public:
    // Creates the pipe server and blocks until the host connects.
    bool open(const std::string& pipeName) {
        pipe_ = CreateNamedPipeA(pipeName.c_str(),
                                 PIPE_ACCESS_OUTBOUND,
                                 PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                                 1, 1 << 20, 1 << 20, 0, nullptr);
        if (pipe_ == INVALID_HANDLE_VALUE) return false;
        logJson("pipe", ",\"message\":\"waiting for host\"");
        if (!ConnectNamedPipe(pipe_, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED) return false;
        pending_.resize(size_t(kMaxFrameW) * kMaxFrameH * 3 / 2);
        running_ = true;
        writer_ = std::thread([this] { writerLoop(); });
        return true;
    }

    // Called on the libobs video thread: copy the frame out and return
    // immediately. The writer thread drains to the pipe; if the host is slow,
    // older frames are simply overwritten (latest wins).
    void publish(uint32_t width, uint32_t height, const uint8_t* y, uint32_t yPitch,
                 const uint8_t* uv, uint32_t uvPitch, uint64_t timestamp) {
        if (!running_ || width > kMaxFrameW || height > kMaxFrameH) return;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            FrameHeader header{0x4652414Du, width, height, 0, timestamp, uint64_t(size_t(width) * height * 3 / 2)};
            memcpy(pending_.data(), &header, sizeof(header));
            uint8_t* dstY = pending_.data() + sizeof(header);
            uint8_t* dstUv = dstY + size_t(width) * height;
            for (uint32_t row = 0; row < height; row++)
                memcpy(dstY + size_t(row) * width, y + size_t(row) * yPitch, width);
            for (uint32_t row = 0; row < height / 2; row++)
                memcpy(dstUv + size_t(row) * width, uv + size_t(row) * uvPitch, width);
            fresh_ = true;
        }
        cv_.notify_one();
    }

    void close() {
        running_ = false;
        cv_.notify_one();
        if (writer_.joinable()) writer_.join();
        if (pipe_ != INVALID_HANDLE_VALUE) { CloseHandle(pipe_); pipe_ = INVALID_HANDLE_VALUE; }
    }

    ~PipeFrames() { close(); }

private:
    void writerLoop() {
        std::vector<uint8_t> out(size_t(kMaxFrameW) * kMaxFrameH * 3 / 2);
        while (running_) {
            size_t bytes = 0;
            {
                std::unique_lock<std::mutex> lock(mutex_);
                cv_.wait(lock, [this] { return fresh_ || !running_; });
                if (!running_) break;
                const auto* header = reinterpret_cast<const FrameHeader*>(pending_.data());
                bytes = sizeof(FrameHeader) + size_t(header->payloadBytes);
                memcpy(out.data(), pending_.data(), bytes);
                fresh_ = false;
            }
            if (!writeAll(out.data(), bytes)) break;
        }
    }

    bool writeAll(const void* data, size_t bytes) {
        const uint8_t* p = static_cast<const uint8_t*>(data);
        size_t left = bytes;
        while (left > 0 && running_) {
            DWORD written = 0;
            if (!WriteFile(pipe_, p, DWORD(std::min<size_t>(left, 1 << 24)), &written, nullptr)) return false;
            if (written == 0) return false;
            p += written;
            left -= written;
        }
        return true;
    }

    HANDLE pipe_ = INVALID_HANDLE_VALUE;
    std::vector<uint8_t> pending_;
    std::mutex mutex_;
    std::condition_variable cv_;
    std::thread writer_;
    bool fresh_ = false;
    std::atomic<bool> running_{false};
};

class GameCapture {
public:
    explicit GameCapture(Options opt) : opt_(std::move(opt)) {}

    int run() {
        registerVulkanLayers(opt_.runtimeDir);
        if (!frames_.open(opt_.pipeName)) {
            logJson("error", ",\"message\":\"could not create frame pipe\"");
            return 1;
        }
        base_set_log_handler(&obsLogToStderr, nullptr);
        if (!obs_startup("en-US", nullptr, nullptr)) {
            logJson("error", ",\"message\":\"obs_startup failed\"");
            return 1;
        }
        if (!loadWinCapture()) return shutdown(1);
        if (!resetVideo(1280, 720)) return shutdown(1);

        struct obs_audio_info aai = {};
        aai.samples_per_sec = 48000;
        aai.speakers = SPEAKERS_STEREO;
        obs_reset_audio(&aai);
        logJson("audio");

        // Every compositor frame (60fps at 60fps output). Halving this capped
        // recorded gameplay at 30 unique fps — visible stutter next to the
        // 60fps canvas. The writer thread drops to latest-wins under load, so
        // a slow host degrades gracefully instead of backing up.
        obs_add_raw_video_callback2(nullptr, 1, &GameCapture::onFrame, this);
        logJson("callback");

        // Before any wait loop so "stop" cancels a pending search immediately.
        startStdinWatcher();

        if (opt_.anyFullscreen) {
            if (!createFullscreenSource()) return shutdown(stopRequested_ ? 0 : 1);
            return shutdown(0);
        }
        if (!createWindowedSource()) return shutdown(stopRequested_ ? 0 : 1);

        logJson("ready");
        eventLoop();
        return shutdown(0);
    }

private:
    bool loadWinCapture() {
        std::string bin = opt_.runtimeDir + "/core/win-capture/win-capture.dll";
        std::string data = opt_.runtimeDir + "/core/win-capture/data";
        int rc = obs_open_module(&module_, bin.c_str(), data.c_str());
        if (rc != 0 || !module_) {
            logJson("error", ",\"message\":\"could not load win-capture.dll (rc=" + std::to_string(rc) + ")\"");
            return false;
        }
        obs_init_module(module_);
        logJson("module", ",\"name\":\"win-capture\"");
        return true;
    }

    bool resetVideo(uint32_t width, uint32_t height) {
        struct obs_video_info ovi = {};
        ovi.graphics_module = "libobs-d3d11";
        ovi.fps_num = 60;
        ovi.fps_den = 1;
        ovi.base_width = width;
        ovi.base_height = height;
        ovi.output_width = width;
        ovi.output_height = height;
        ovi.output_format = VIDEO_FORMAT_NV12;
        ovi.adapter = 0;
        ovi.gpu_conversion = true;
        ovi.colorspace = VIDEO_CS_DEFAULT;
        ovi.range = VIDEO_RANGE_DEFAULT;
        ovi.scale_type = OBS_SCALE_BILINEAR;
        int rc = obs_reset_video(&ovi);
        if (rc != 0) {
            logJson("error", ",\"message\":\"obs_reset_video failed (rc=" + std::to_string(rc) + ")\"");
            return false;
        }
        logJson("video", ",\"width\":" + std::to_string(width) + ",\"height\":" + std::to_string(height));
        return true;
    }

    obs_data_t* baseSettings() {
        obs_data_t* settings = obs_data_create();
        obs_data_set_bool(settings, "capture_cursor", false);
        // Anti-cheat compatibility hook (OBS option of the same purpose):
        // required for Easy Anti-Cheat / BattlEye games such as Rocket League.
        obs_data_set_bool(settings, "anti_cheat_hook", opt_.antiCheat);
        obs_data_set_int(settings, "priority", 2); // WINDOW_PRIORITY_EXE
        return settings;
    }

    // Shared by window-targeted and fullscreen capture: the OBS source is a
    // window-mode game_capture with the full "title:class:exe" triple and
    // WINDOW_PRIORITY_EXE, so it survives later title changes.
    bool createSourceFromMatch(const WindowMatch& m, const char* mode) {
        obs_data_t* settings = baseSettings();
        obs_data_set_string(settings, "capture_mode", "window");
        obs_data_set_string(settings, "window", m.obsWindowString.c_str());
        logJson("trace", ",\"step\":\"create-begin\"");
        source_ = obs_source_create("game_capture", "Syrudas game capture", settings, nullptr);
        logJson("trace", ",\"step\":\"create-end\"");
        obs_data_release(settings);
        if (!source_) {
            logJson("error", ",\"message\":\"game_capture create failed\"");
            return false;
        }
        obs_set_output_source(0, source_);
        logJson("source", std::string(",\"mode\":\"") + mode + "\",\"window\":\"" + jsonEscape(m.title) + "\",\"exe\":\"" + jsonEscape(m.exe) + "\"");
        return true;
    }

    // Fullscreen capture that works no matter which app has focus, and moves
    // on to the next fullscreen game when the current one closes. Locating the
    // window here (by geometry) instead of asking OBS's foreground-only
    // any_fullscreen mode is what makes both behaviors possible.
    bool createFullscreenSource() {
        bool announced = false;
        int loops = 0, scans = 0;
        while (!stopRequested_) {
            WindowMatch m;
            if (findFullscreenWindow(m)) {
                if (!createSourceFromMatch(m, "any_fullscreen")) return false;
                logJson("ready");
                eventLoop(&m.hwnd);
                obs_set_output_source(0, nullptr);
                obs_source_release(source_);
                source_ = nullptr;
                hooked_ = false;
                if (!stopRequested_) logJson("detached", ",\"message\":\"fullscreen window closed; looking for the next fullscreen window\"");
                announced = false;
                loops = 0;
                scans = 0;
                continue;
            }
            if (!announced) {
                announced = true;
                logJson("waiting", ",\"message\":\"no fullscreen window is open yet\"");
            }
            // Snapshots of what is actually on screen land in the host
            // diagnostics log so a stuck search is diagnosable afterwards.
            if (scans < 6 && (loops == 1 || loops == 3 || loops % 20 == 0)) {
                scans++;
                logJson("scan", ",\"message\":\"" + jsonEscape(describeVisibleWindows()) + "\"");
            }
            loops++;
            std::this_thread::sleep_for(std::chrono::seconds(2));
        }
        logJson("stopped", ",\"message\":\"stopped while waiting for a fullscreen window\"");
        return true;
    }

    bool createWindowedSource() {
        // Keep looking for the target window until it appears or we're
        // stopped — games launch after the layer is created all the time.
        bool announced = false;
        int loops = 0, scans = 0;
        while (!stopRequested_) {
            WindowMatch m;
            if (findTargetWindow(opt_, m)) return createSourceFromMatch(m, "window");
            if (!announced) {
                announced = true;
                const std::string target = opt_.title.empty() ? opt_.exe : opt_.title;
                logJson("waiting", ",\"target\":\"" + jsonEscape(target) + "\",\"message\":\"target window not found yet\"");
            }
            // Answerable-from-log diagnostics for a stuck search.
            if (scans < 6 && (loops == 1 || loops == 3 || loops % 20 == 0)) {
                scans++;
                logJson("scan", ",\"target\":\"" + jsonEscape(opt_.title.empty() ? opt_.exe : opt_.title) + "\",\"message\":\"" + jsonEscape(describeVisibleWindows()) + "\"");
            }
            loops++;
            std::this_thread::sleep_for(std::chrono::seconds(2));
        }
        logJson("stopped", ",\"message\":\"stopped while waiting for the target window\"");
        return false;
    }

    static void onFrame(void* param, struct video_data* frame) {
        auto* self = static_cast<GameCapture*>(param);
        struct video_output_info info = {};
        // video_data carries NV12 at the current output size.
        uint32_t width = 0, height = 0;
        struct obs_video_info ovi = {};
        if (obs_get_video_info(&ovi)) {
            width = ovi.output_width;
            height = ovi.output_height;
        }
        if (!width || !frame->data[0]) return;
        // Until the game is actually hooked the compositor emits black frames
        // at the startup resolution — don't stream those to the host.
        if (!self->source_ || !obs_source_get_width(self->source_)) return;
        self->frames_.publish(width, height, frame->data[0], frame->linesize[0],
                              frame->data[1], frame->linesize[1], frame->timestamp);
        self->framesPublished_++;
    }

    // "stop" line or EOF on stdin ends the capture. Started before any wait
    // loop so "stop" cancels a pending window search immediately.
    void startStdinWatcher() {
        std::thread stdinThread([this] {
            std::string line;
            while (std::getline(std::cin, line)) {
                if (line == "stop") break;
            }
            stopRequested_ = true;
        });
        stdinThread.detach();
    }

    void eventLoop(const HWND* targetWindow = nullptr) {
        uint32_t curW = 0, curH = 0;
        while (!stopRequested_) {
            std::this_thread::sleep_for(std::chrono::milliseconds(500));
            // Fullscreen mode retargets when its window dies; window mode
            // keeps its source (OBS re-attaches to the same window itself).
            if (targetWindow && !IsWindow(*targetWindow)) return;
            if (!source_) continue;
            uint32_t w = obs_source_get_width(source_);
            uint32_t h = obs_source_get_height(source_);
            if (w > 0 && h > 0 && (w != curW || h != curH)) {
                if (!hooked_) {
                    hooked_ = true;
                    logJson("hooked");
                }
                // Follow the game's render size so frames arrive unstretched.
                uint32_t tw = w > kMaxFrameW ? kMaxFrameW : w;
                uint32_t th = h > kMaxFrameH ? kMaxFrameH : h;
                obs_remove_raw_video_callback(&GameCapture::onFrame, this);
                if (resetVideo(tw, th)) {
                    curW = w;
                    curH = h;
                }
                obs_add_raw_video_callback2(nullptr, 1, &GameCapture::onFrame, this);
            }
        }
        if (stopRequested_) logJson("stopping", ",\"frames\":" + std::to_string(framesPublished_.load()));
    }

    int shutdown(int code) {
        obs_remove_raw_video_callback(&GameCapture::onFrame, this);
        if (source_) {
            obs_set_output_source(0, nullptr);
            obs_source_release(source_);
            source_ = nullptr;
        }
        obs_shutdown();
        logJson("exit", ",\"code\":" + std::to_string(code));
        return code;
    }

    Options opt_;
    obs_module_t* module_ = nullptr;
    obs_source_t* source_ = nullptr;
    PipeFrames frames_;
    std::atomic<bool> stopRequested_{false};
    std::atomic<uint64_t> framesPublished_{0};
    bool hooked_ = false;
};

Options parseArgs(int argc, char** argv) {
    Options opt;
    for (int i = 1; i < argc; i++) {
        std::string arg = argv[i];
        auto next = [&]() -> std::string { return i + 1 < argc ? argv[++i] : ""; };
        if (arg == "--runtime") opt.runtimeDir = next();
        else if (arg == "--pipe") opt.pipeName = next();
        else if (arg == "--exe") opt.exe = next();
        else if (arg == "--title") opt.title = next();
        else if (arg == "--any") opt.anyFullscreen = true;
        else if (arg == "--anti-cheat") opt.antiCheat = true;
    }
    return opt;
}

} // namespace

int main(int argc, char** argv) {
    Options opt = parseArgs(argc, argv);
    if (opt.runtimeDir.empty() || opt.pipeName.empty() ||
        (!opt.anyFullscreen && opt.exe.empty() && opt.title.empty())) {
        std::fprintf(stderr, "usage: syrudas-gamecap --runtime <dir> --pipe <name> [--any | --exe <name> | --title <substr>]\n");
        return 2;
    }
    // Resolve the graphics module and dependencies from our own directory.
    wchar_t exePath[MAX_PATH] = {};
    GetModuleFileNameW(nullptr, exePath, MAX_PATH);
    std::wstring exeDir = exePath;
    size_t slash = exeDir.find_last_of(L"\\/");
    if (slash != std::wstring::npos) exeDir.resize(slash);
    SetDllDirectoryW(exeDir.c_str());

    GameCapture capture(std::move(opt));
    return capture.run();
}

/*
 * syrudas-vcam — virtual camera output helper.
 *
 * Embeds libobs (GPLv2, shipped as separate unmodified OBS binaries in
 * runtime/) to run the win-dshow "virtualcam_output" (Syrudas Virtual Camera,
 * registered by the OBS win-dshow module and rebranded at install time).
 * The Syrudas host pushes the program canvas as NV12 or RGB-family frames
 * over a named pipe; this helper feeds them into a registered async source
 * wired to the virtual camera output.
 *
 * Usage:
 *   syrudas-vcam.exe --runtime <dir> --pipe <\\.\pipe\name>
 *                    --width <w> --height <h> [--fps <n>]
 *
 * Frames on the pipe (little-endian): 32-byte header {"FRAM", u32 width,
 * u32 height, u32 format, u64 timestampNs, u64 payloadBytes} + payload.
 * format: 0 = NV12 (1.5 bpp), 1 = RGBA, 2 = BGRA, 3 = BGRX, 4 = RGBX (4 bpp).
 * Protocol on stdout: newline-delimited JSON status messages.
 * Control on stdin: the line "stop" (or stdin EOF) shuts the output down.
 *
 * The Syrudas Virtual Camera device must be registered on the system first
 * (the app offers a one-time elevated install via regsvr32).
 */

#include <obs.h>
#include <util/platform.h>

#include <Windows.h>

#include <atomic>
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

constexpr uint32_t kFrameMagic = 0x4652414Du; // "FRAM"
constexpr uint32_t kMaxFrameW = 3840;
constexpr uint32_t kMaxFrameH = 2160;

// Frame pixel formats carried on the pipe (header.reserved).
constexpr uint32_t kFormatNV12 = 0;
constexpr uint32_t kFormatRGBA = 1;
constexpr uint32_t kFormatBGRA = 2;
constexpr uint32_t kFormatBGRX = 3;
constexpr uint32_t kFormatRGBX = 4;

uint32_t formatBytesPerPixelTimesTwo(uint32_t format) {
    return format == kFormatNV12 ? 3 : 8; // NV12: 1.5 bpp; RGB family: 4 bpp
}

#pragma pack(push, 1)
struct FrameHeader {
    uint32_t magic;
    uint32_t width;
    uint32_t height;
    uint32_t reserved;
    uint64_t timestamp;
    uint64_t payloadBytes;
};
#pragma pack(pop)

struct Options {
    std::string runtimeDir;
    std::string pipeName;
    uint32_t width = 1280;
    uint32_t height = 720;
    uint32_t fps = 30;
    uint32_t selftestSeconds = 0;
};

std::mutex g_logMutex;

void logJson(const char* type, const std::string& extra = {}) {
    std::lock_guard<std::mutex> lock(g_logMutex);
    std::printf("{\"type\":\"%s\"%s}\n", type, extra.c_str());
    std::fflush(stdout);
}

void obsLogToStderr(int level, const char* msg, va_list args, void*) {
    std::lock_guard<std::mutex> lock(g_logMutex);
    std::vfprintf(stderr, msg, args);
    std::fputc('\n', stderr);
    std::fflush(stderr);
    (void)level;
}

// ---------------------------------------------------------------------------
// Pipe reader: helper is the server, the Electron host connects and writes.
// Frames whose size does not match the configured output are dropped.
// ---------------------------------------------------------------------------
class PipeReader {
public:
    bool open(const std::string& pipeName) {
        // DUPLEX even though the helper only reads: the host connects with a
        // node net.Socket, which always issues reads; on an INBOUND pipe the
        // client handle is write-only and the socket dies with ENOTCONN.
        pipe_ = CreateNamedPipeA(pipeName.c_str(),
                                 PIPE_ACCESS_DUPLEX,
                                 PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                                 1, 1 << 20, 1 << 20, 0, nullptr);
        if (pipe_ == INVALID_HANDLE_VALUE) {
            logJson("error", ",\"message\":\"CreateNamedPipe failed (" + std::to_string(GetLastError()) + ") for " + pipeName + "\"");
            return false;
        }
        logJson("pipe", ",\"message\":\"waiting for host\"");
        if (!ConnectNamedPipe(pipe_, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED) {
            logJson("error", ",\"message\":\"pipe connect failed (" + std::to_string(GetLastError()) + ")\"");
            return false;
        }
        logJson("connected");
        return true;
    }

    // Reads one frame; returns false when the host disconnects or stop is
    // set. Plain blocking reads; the host closing the socket or a CancelIoEx
    // from the stop watcher breaks the read.
    bool readFrame(FrameHeader& header, std::vector<uint8_t>& payload, const std::atomic<bool>& stop) {
        if (stop) return false;
        if (!readAll(&header, sizeof(header))) return false;
        if (header.magic != kFrameMagic || header.width > kMaxFrameW || header.height > kMaxFrameH ||
            header.reserved > kFormatRGBX ||
            header.payloadBytes > uint64_t(kMaxFrameW) * kMaxFrameH * 4) {
            logJson("error", ",\"message\":\"frame stream desynchronized\"");
            return false;
        }
        payload.resize(size_t(header.payloadBytes));
        return readAll(payload.data(), payload.size());
    }

    // Breaks a blocking ReadFile so the frame loop can exit promptly.
    void cancel() {
        if (pipe_ != INVALID_HANDLE_VALUE) CancelIoEx(pipe_, nullptr);
    }

    void close() {
        if (pipe_ != INVALID_HANDLE_VALUE) { CloseHandle(pipe_); pipe_ = INVALID_HANDLE_VALUE; }
    }
    ~PipeReader() { close(); }

private:
    bool readAll(void* data, size_t bytes) {
        uint8_t* p = static_cast<uint8_t*>(data);
        size_t left = bytes;
        while (left > 0) {
            DWORD got = 0;
            if (!ReadFile(pipe_, p, DWORD(std::min<size_t>(left, 1 << 24)), &got, nullptr)) return false;
            if (got == 0) return false;
            p += got;
            left -= got;
        }
        return true;
    }
    HANDLE pipe_ = INVALID_HANDLE_VALUE;
};

class VirtualCamera {
public:
    explicit VirtualCamera(Options opt) : opt_(std::move(opt)) {}

    int run() {
        base_set_log_handler(&obsLogToStderr, nullptr);
        if (!obs_startup("en-US", nullptr, nullptr)) {
            logJson("error", ",\"message\":\"obs_startup failed\"");
            return 1;
        }
        if (!loadModule(opt_.runtimeDir + "/core/win-dshow/win-dshow.dll",
                        (opt_.runtimeDir + "/core/win-dshow/data").c_str(), "win-dshow", dshowModule_)) return shutdown(1);
        if (!loadModule(opt_.runtimeDir + "/core/syrudas-vcam/syrudas-vcam-source.dll",
                        nullptr, "syrudas-vcam-source", sourceModule_)) return shutdown(1);
        if (!resetVideo()) return shutdown(1);

        struct obs_audio_info aai = {};
        aai.samples_per_sec = 48000;
        aai.speakers = SPEAKERS_STEREO;
        obs_reset_audio(&aai);

        source_ = obs_source_create("syrudas_vcam_source", "Syrudas program feed", nullptr, nullptr);
        if (!source_) {
            logJson("error", ",\"message\":\"could not create program feed source\"");
            return shutdown(1);
        }
        obs_set_output_source(0, source_);

        // Async NV12 frames need a YUV->RGB color matrix or they render black.
        video_format_get_parameters(VIDEO_CS_709, VIDEO_RANGE_PARTIAL, colorMatrix_, colorRangeMin_, colorRangeMax_);

        output_ = obs_output_create("virtualcam_output", "syrudas-vcam", nullptr, nullptr);
        if (!output_) {
            logJson("error", ",\"message\":\"virtualcam_output unavailable — win-dshow did not load\"");
            return shutdown(1);
        }
        obs_output_set_media(output_, obs_get_video(), obs_get_audio());
        if (!obs_output_start(output_)) {
            logJson("error", ",\"message\":\"virtual camera failed to start — is the Syrudas Virtual Camera device installed?\"");
            return shutdown(1);
        }
        logJson("started", ",\"width\":" + std::to_string(opt_.width) + ",\"height\":" + std::to_string(opt_.height));

        if (opt_.selftestSeconds > 0) {
            // Self-test: generate frames in-process (no pipe) to isolate the
            // obs chain from the pipe transport.
            const size_t frameBytes = size_t(opt_.width) * opt_.height * 3 / 2;
            std::vector<uint8_t> payload(frameBytes);
            uint64_t n = 0;
            const uint64_t total = uint64_t(opt_.selftestSeconds) * opt_.fps;
            uint64_t next = os_gettime_ns();
            while (n < total) {
                uint8_t luma = uint8_t((n * 4) & 0xff);
                std::memset(payload.data(), luma, size_t(opt_.width) * opt_.height);
                std::memset(payload.data() + size_t(opt_.width) * opt_.height, 128, frameBytes - size_t(opt_.width) * opt_.height);
                struct obs_source_frame frame = {};
                frame.format = VIDEO_FORMAT_NV12;
                frame.width = opt_.width;
                frame.height = opt_.height;
                frame.timestamp = os_gettime_ns();
                frame.data[0] = payload.data();
                frame.linesize[0] = opt_.width;
                frame.data[1] = payload.data() + size_t(opt_.width) * opt_.height;
                frame.linesize[1] = opt_.width;
                std::memcpy(frame.color_matrix, colorMatrix_, sizeof(colorMatrix_));
                std::memcpy(frame.color_range_min, colorRangeMin_, sizeof(colorRangeMin_));
                std::memcpy(frame.color_range_max, colorRangeMax_, sizeof(colorRangeMax_));
                obs_source_output_video(source_, &frame);
                n++;
                next += 1000000000ULL / opt_.fps;
                os_sleepto_ns(next);
            }
            logJson("stopping", ",\"frames\":" + std::to_string(n) + ",\"selftest\":true");
            return shutdown(0);
        }

        if (!pipe_.open(opt_.pipeName)) {
            logJson("error", ",\"message\":\"could not create frame pipe\"");
            return shutdown(1);
        }
        logJson("ready");

        // stdin watcher: "stop" line or EOF ends the output. Raw handle I/O,
        // polled so a host disconnect (EOF) is detected promptly.
        std::thread stdinThread([this] {
            HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
            if (in == nullptr || in == INVALID_HANDLE_VALUE) {
                stopRequested_ = true;
                return;
            }
            DWORD fileType = GetFileType(in);
            std::string line;
            char buf[256];
            for (;;) {
                if (fileType == FILE_TYPE_PIPE) {
                    DWORD avail = 0;
                    if (!PeekNamedPipe(in, nullptr, 0, nullptr, &avail, nullptr)) break; // EOF / host gone
                    if (avail == 0) { Sleep(20); continue; }
                }
                DWORD got = 0;
                if (!ReadFile(in, buf, sizeof(buf), &got, nullptr) || got == 0) break;
                line.append(buf, got);
                size_t pos;
                while ((pos = line.find('\n')) != std::string::npos) {
                    std::string l = line.substr(0, pos);
                    line.erase(0, pos + 1);
                    if (l == "stop" || l == "stop\r") { stopRequested_ = true; pipe_.cancel(); return; }
                }
            }
            stopRequested_ = true;
            pipe_.cancel();
        });
        stdinThread.detach();

        FrameHeader header = {};
        std::vector<uint8_t> payload;
        while (!stopRequested_ && pipe_.readFrame(header, payload, stopRequested_)) {
            if (header.width != opt_.width || header.height != opt_.height) continue; // size change mid-run: drop
            // header.reserved carries the pixel format (see kFormat* above).
            const uint32_t fmt = header.reserved;
            const uint64_t expectedBytes = uint64_t(header.width) * header.height * formatBytesPerPixelTimesTwo(fmt) / 2;
            if (header.payloadBytes != expectedBytes) continue; // size/format mismatch: drop
            struct obs_source_frame frame = {};
            frame.width = header.width;
            frame.height = header.height;
            // Stamp with the libobs clock, not the host's timestamp domain —
            // async frames whose timestamps don't line up with the video
            // thread's os_gettime_ns() clock are never presented.
            frame.timestamp = os_gettime_ns();
            frame.data[0] = payload.data();
            if (fmt == kFormatNV12) {
                frame.format = VIDEO_FORMAT_NV12;
                frame.linesize[0] = header.width;
                frame.data[1] = payload.data() + size_t(header.width) * header.height;
                frame.linesize[1] = header.width;
                frame.full_range = false;
                std::memcpy(frame.color_matrix, colorMatrix_, sizeof(colorMatrix_));
                std::memcpy(frame.color_range_min, colorRangeMin_, sizeof(colorRangeMin_));
                std::memcpy(frame.color_range_max, colorRangeMax_, sizeof(colorRangeMax_));
            } else {
                // RGB family: single plane, full range, no YUV conversion.
                switch (fmt) {
                case kFormatRGBA: frame.format = VIDEO_FORMAT_RGBA; break;
                case kFormatBGRA: frame.format = VIDEO_FORMAT_BGRA; break;
                case kFormatBGRX: frame.format = VIDEO_FORMAT_BGRX; break;
                default:          frame.format = VIDEO_FORMAT_RGBA; break; // RGBX: same byte order, opaque alpha
                }
                frame.linesize[0] = header.width * 4;
                frame.full_range = true;
            }
            obs_source_output_video(source_, &frame);
            framesPushed_++;
        }
        logJson("stopping", ",\"frames\":" + std::to_string(framesPushed_.load()));
        return shutdown(0);
    }

private:
    bool loadModule(const std::string& bin, const char* data, const char* name, obs_module_t*& out) {
        int rc = obs_open_module(&out, bin.c_str(), data);
        if (rc != 0 || !out) {
            logJson("error", ",\"message\":\"could not load module (rc=" + std::to_string(rc) + ")\"");
            return false;
        }
        obs_init_module(out);
        logJson("module", ",\"name\":\"" + std::string(name) + "\"");
        return true;
    }

    bool resetVideo() {
        struct obs_video_info ovi = {};
        ovi.graphics_module = "libobs-d3d11";
        ovi.fps_num = opt_.fps;
        ovi.fps_den = 1;
        ovi.base_width = opt_.width;
        ovi.base_height = opt_.height;
        ovi.output_width = opt_.width;
        ovi.output_height = opt_.height;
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
        return true;
    }

    int shutdown(int code) {
        if (output_) { obs_output_stop(output_); obs_output_release(output_); output_ = nullptr; }
        if (source_) { obs_set_output_source(0, nullptr); obs_source_release(source_); source_ = nullptr; }
        obs_shutdown();
        logJson("exit", ",\"code\":" + std::to_string(code));
        return code;
    }

    Options opt_;
    float colorMatrix_[16] = {};
    float colorRangeMin_[3] = {};
    float colorRangeMax_[3] = {};
    obs_module_t* dshowModule_ = nullptr;
    obs_module_t* sourceModule_ = nullptr;
    obs_source_t* source_ = nullptr;
    obs_output_t* output_ = nullptr;
    PipeReader pipe_;
    std::atomic<bool> stopRequested_{false};
    std::atomic<uint64_t> framesPushed_{0};
};

} // namespace

int main(int argc, char** argv) {
    Options opt;
    for (int i = 1; i < argc; i++) {
        std::string arg = argv[i];
        auto next = [&]() -> std::string { return i + 1 < argc ? argv[++i] : ""; };
        if (arg == "--runtime") opt.runtimeDir = next();
        else if (arg == "--pipe") opt.pipeName = next();
        else if (arg == "--width") opt.width = uint32_t(std::strtoul(next().c_str(), nullptr, 10));
        else if (arg == "--height") opt.height = uint32_t(std::strtoul(next().c_str(), nullptr, 10));
        else if (arg == "--fps") opt.fps = uint32_t(std::strtoul(next().c_str(), nullptr, 10));
        else if (arg == "--selftest") opt.selftestSeconds = uint32_t(std::strtoul(next().c_str(), nullptr, 10));
    }
    if (opt.runtimeDir.empty() || (opt.pipeName.empty() && !opt.selftestSeconds) || !opt.width || !opt.height) {
        std::fprintf(stderr, "usage: syrudas-vcam --runtime <dir> --pipe <name> --width <w> --height <h> [--fps <n>]\n");
        return 2;
    }
    if (opt.width > kMaxFrameW || opt.height > kMaxFrameH) {
        std::fprintf(stderr, "resolution too large\n");
        return 2;
    }
    if (!opt.fps) opt.fps = 30;

    wchar_t exePath[MAX_PATH] = {};
    GetModuleFileNameW(nullptr, exePath, MAX_PATH);
    std::wstring exeDir = exePath;
    size_t slash = exeDir.find_last_of(L"\\/");
    if (slash != std::wstring::npos) exeDir.resize(slash);
    SetDllDirectoryW(exeDir.c_str());

    VirtualCamera vcam(std::move(opt));
    return vcam.run();
}

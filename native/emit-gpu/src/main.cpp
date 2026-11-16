// Emit Studio - native D3D12 H.264 encoding host.
// Encoder foundation: DX12VideoEncoding, Copyright 2024 Artem Suprunov (MIT).
#include "pch.h"
#include "EncoderAPI.h"
#include "Utils.h"
#include <dxgi1_6.h>
#include <fcntl.h>
#include <io.h>
#include <cstdlib>
#include <cstring>
#include <cwchar>
#include <fstream>

using Microsoft::WRL::ComPtr;
using namespace DX12VideoEncoding;

namespace {

struct Options {
    uint32_t width = 1280;
    uint32_t height = 720;
    uint32_t fps = 30;
    uint32_t gop = 60;
    double bitrateMbps = 8.0;
    std::string rateControl = "CBR";
    uint32_t quality = 20;
    bool probe = false;
};

std::string Argument(int& index, int argc, char** argv) {
    if (index + 1 >= argc) throw std::runtime_error(std::string("Missing value for ") + argv[index]);
    return argv[++index];
}

uint32_t Number(const std::string& value, uint32_t minimum, uint32_t maximum, const char* name) {
    const unsigned long parsed = std::strtoul(value.c_str(), nullptr, 10);
    if (parsed < minimum || parsed > maximum) throw std::runtime_error(std::string("Invalid ") + name);
    return static_cast<uint32_t>(parsed);
}

Options ParseOptions(int argc, char** argv) {
    Options options;
    for (int index = 1; index < argc; ++index) {
        const std::string argument = argv[index];
        if (argument == "--probe") options.probe = true;
        else if (argument == "--width") options.width = Number(Argument(index, argc, argv), 64, 3840, "width");
        else if (argument == "--height") options.height = Number(Argument(index, argc, argv), 64, 2160, "height");
        else if (argument == "--fps") options.fps = Number(Argument(index, argc, argv), 1, 60, "fps");
        else if (argument == "--gop") options.gop = Number(Argument(index, argc, argv), 1, 240, "GOP");
        else if (argument == "--bitrate") options.bitrateMbps = std::stod(Argument(index, argc, argv));
        else if (argument == "--rate-control") options.rateControl = Argument(index, argc, argv);
        else if (argument == "--quality") options.quality = Number(Argument(index, argc, argv), 0, 51, "quality");
        else throw std::runtime_error("Unknown argument: " + argument);
    }
    if (options.width % 2 || options.height % 2) throw std::runtime_error("NV12 dimensions must be even");
    if (options.bitrateMbps < 1 || options.bitrateMbps > 80) throw std::runtime_error("Bitrate must be between 1 and 80 Mbps");
    if (options.rateControl != "CBR" && options.rateControl != "VBR" && options.rateControl != "CQP") {
        throw std::runtime_error("Rate control must be CBR, VBR, or CQP");
    }
    return options;
}

ComPtr<IDXGIAdapter1> SelectAdapter(const ComPtr<IDXGIFactory6>& factory) {
    ComPtr<IDXGIAdapter1> adapter;
    for (UINT index = 0;; ++index) {
        ComPtr<IDXGIAdapter1> candidate;
        if (factory->EnumAdapterByGpuPreference(index, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE,
            IID_PPV_ARGS(&candidate)) == DXGI_ERROR_NOT_FOUND) break;
        DXGI_ADAPTER_DESC1 description{};
        ThrowIfFailed(candidate->GetDesc1(&description));
        if (description.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
        if (SUCCEEDED(D3D12CreateDevice(candidate.Get(), D3D_FEATURE_LEVEL_11_0, _uuidof(ID3D12Device), nullptr))) {
            adapter = candidate;
            break;
        }
    }
    if (!adapter) throw std::runtime_error("No hardware D3D12 adapter supports Emit GPU");
    return adapter;
}

class Nv12Frame final : public IRawFrameData {
public:
    Nv12Frame(uint32_t width, uint32_t height)
        : m_width(width), m_height(height), m_pixels(static_cast<size_t>(width) * height * 3 / 2) {}
    void* GetY() const override { return m_pixels.data(); }
    void* GetUV() const override { return m_pixels.data() + static_cast<size_t>(m_width) * m_height; }
    size_t GetLinesizeY() const override { return m_width; }
    size_t GetLinesizeUV() const override { return m_width; }
    uint32_t GetWidth() const override { return m_width; }
    uint32_t GetHeight() const override { return m_height; }
private:
    uint32_t m_width;
    uint32_t m_height;
    mutable std::vector<uint8_t> m_pixels;
};

bool ReadExact(void* destination, size_t bytes) {
    auto* output = static_cast<char*>(destination);
    size_t total = 0;
    while (total < bytes) {
        std::cin.read(output + total, static_cast<std::streamsize>(bytes - total));
        const auto received = std::cin.gcount();
        if (received <= 0) return false;
        total += static_cast<size_t>(received);
    }
    return true;
}

void WriteEncodedFrame(const EncodedFrame& frame) {
    if (frame.encodedData.empty()) throw std::runtime_error("GPU returned an empty H.264 frame");
    if (std::fwrite(frame.encodedData.data(), 1, frame.encodedData.size(), stdout) != frame.encodedData.size()) {
        throw std::runtime_error("Could not write the H.264 bitstream");
    }
    std::fflush(stdout);
}

} // namespace

int main(int argc, char** argv) {
    try {
        const Options options = ParseOptions(argc, argv);
        ThrowIfFailed(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
        ComPtr<IDXGIFactory6> factory;
        ThrowIfFailed(CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)));
        auto adapter = SelectAdapter(factory);
        DXGI_ADAPTER_DESC1 description{};
        ThrowIfFailed(adapter->GetDesc1(&description));
        ComPtr<ID3D12Device> device;
        ThrowIfFailed(D3D12CreateDevice(adapter.Get(), D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&device)));

        EncoderConfiguration configuration{};
        configuration.width = options.probe ? 640 : options.width;
        configuration.height = options.probe ? 360 : options.height;
        configuration.fps.numerator = options.fps;
        configuration.fps.denominator = 1;
        configuration.keyFrameInterval = options.gop;
        configuration.bFramesCount = 0;
        configuration.maxReferenceFrameCount = 1;
        configuration.rateControl = options.rateControl;
        configuration.targetBitrate = static_cast<uint64_t>(options.bitrateMbps * 1000000.0);
        configuration.quality = options.quality;
        auto encoder = CreateH264Encoder(device, configuration);

        char adapterName[256]{};
        size_t converted = 0;
        wcstombs_s(&converted, adapterName, description.Description, _TRUNCATE);
        std::cerr << "Emit GPU ready | adapter=" << adapterName << " | API=D3D12 | input=NV12 | codec=H264 High"
            << " | rateControl=" << options.rateControl << std::endl;
        if (options.probe) return 0;

        _setmode(_fileno(stdin), _O_BINARY);
        _setmode(_fileno(stdout), _O_BINARY);
        uint64_t frameNumber = 0;
        uint64_t totalBytes = 0;
        const auto reportProgress = [&]() {
            if (frameNumber % 15 == 0) {
                std::cerr << "Emit GPU progress | frames=" << frameNumber << " | bytes=" << totalBytes << std::endl;
            }
        };
        while (true) {
            auto input = std::make_shared<Nv12Frame>(options.width, options.height);
            if (!ReadExact(input->GetY(), static_cast<size_t>(options.width) * options.height * 3 / 2)) break;
            encoder->PushFrame(input);
            while (encoder->StartEncodingPushedFrame()) {
                EncodedFrame encoded;
                if (!encoder->WaitForEncodedFrame(encoded)) throw std::runtime_error("GPU encoding was interrupted");
                WriteEncodedFrame(encoded);
                ++frameNumber;
                totalBytes += encoded.encodedData.size();
                reportProgress();
            }
        }
        if (!std::cin.eof()) throw std::runtime_error("Input ended inside an incomplete NV12 frame");
        encoder->Flush();
        while (encoder->StartEncodingPushedFrame()) {
            EncodedFrame encoded;
            if (!encoder->WaitForEncodedFrame(encoded)) throw std::runtime_error("GPU flush was interrupted");
            WriteEncodedFrame(encoded);
            ++frameNumber;
            totalBytes += encoded.encodedData.size();
            reportProgress();
        }
        if (frameNumber == 0) throw std::runtime_error("No complete NV12 frames were received");
        std::cerr << "Emit GPU complete | frames=" << frameNumber << std::endl;
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "Emit GPU error: " << error.what() << std::endl;
        return 1;
    }
}

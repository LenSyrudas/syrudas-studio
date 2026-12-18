/* Minimal D3D11 test target for syrudas-gamecap: a window presenting a
 * smoothly animated color wash via a swapchain, in-process (single process,
 * window-owning thread renders), which is what game capture hooks.
 *
 * Flags:
 *   --exclusive  switch the swapchain to exclusive fullscreen (SetFullscreenState)
 *   --borderless cover the primary monitor with a WS_POPUP windowed swapchain */
#include <Windows.h>
#include <d3d11.h>
#include <cmath>
#include <cstring>

#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "shell32.lib")

static ID3D11Device* g_device = nullptr;
static ID3D11DeviceContext* g_ctx = nullptr;
static IDXGISwapChain* g_swap = nullptr;
static ID3D11RenderTargetView* g_rtv = nullptr;
static bool g_running = true;

LRESULT CALLBACK wndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_DESTROY) { g_running = false; PostQuitMessage(0); return 0; }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, PWSTR, int show) {
    bool exclusive = false, borderless = false;
    int argc = 0;
    if (LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc)) {
        for (int i = 1; i < argc; i++) {
            if (wcscmp(argv[i], L"--exclusive") == 0) exclusive = true;
            else if (wcscmp(argv[i], L"--borderless") == 0) borderless = true;
        }
        LocalFree(argv);
    }
    SetProcessDPIAware();

    const int screenW = GetSystemMetrics(SM_CXSCREEN);
    const int screenH = GetSystemMetrics(SM_CYSCREEN);
    const int w = (exclusive || borderless) ? screenW : 960;
    const int h = (exclusive || borderless) ? screenH : 540;

    WNDCLASSW wc = {};
    wc.lpfnWndProc = wndProc;
    wc.hInstance = inst;
    wc.lpszClassName = L"SyrudasGameCapTestApp";
    wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
    RegisterClassW(&wc);
    const DWORD style = borderless ? (WS_POPUP | WS_VISIBLE) : (WS_OVERLAPPEDWINDOW | WS_VISIBLE);
    HWND hwnd = CreateWindowExW(0, wc.lpszClassName, L"GameCap Test Pattern", style,
                                (borderless || exclusive) ? 0 : 200, (borderless || exclusive) ? 0 : 120, w, h, nullptr, nullptr, inst, nullptr);
    ShowWindow(hwnd, show);
    // OBS's "any fullscreen" game capture only ever inspects the FOREGROUND
    // window (get_fullscreen_window -> GetForegroundWindow), so the target
    // has to be the front window for that mode to attach.
    SetForegroundWindow(hwnd);

    DXGI_SWAP_CHAIN_DESC sd = {};
    sd.BufferCount = 2;
    sd.BufferDesc.Width = UINT(w);
    sd.BufferDesc.Height = UINT(h);
    sd.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
    sd.OutputWindow = hwnd;
    sd.SampleDesc.Count = 1;
    sd.Windowed = TRUE;
    sd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
    D3D_FEATURE_LEVEL levels[] = { D3D_FEATURE_LEVEL_11_0 };
    if (FAILED(D3D11CreateDeviceAndSwapChain(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, levels, 1,
                                             D3D11_SDK_VERSION, &sd, &g_swap, &g_device, nullptr, &g_ctx)))
        return 1;

    ID3D11Texture2D* back = nullptr;
    g_swap->GetBuffer(0, IID_PPV_ARGS(&back));
    g_device->CreateRenderTargetView(back, nullptr, &g_rtv);
    back->Release();

    // Flip to exclusive fullscreen after the swapchain exists — the same
    // order real games do it in (windowed boot, then display-mode switch).
    if (exclusive) g_swap->SetFullscreenState(TRUE, nullptr);

    MSG msg = {};
    float t = 0.f;
    while (g_running) {
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        t += 0.016f;
        float color[4] = { 0.5f + 0.5f * sinf(t), 0.5f + 0.5f * sinf(t * 1.7f + 1.f), 0.5f + 0.5f * sinf(t * 2.3f + 2.f), 1.f };
        g_ctx->OMSetRenderTargets(1, &g_rtv, nullptr);
        g_ctx->ClearRenderTargetView(g_rtv, color);
        g_swap->Present(1, 0);
    }
    g_rtv->Release(); g_swap->Release(); g_ctx->Release(); g_device->Release();
    return 0;
}

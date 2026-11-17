/*
 * syrudas-vcam-source — tiny libobs module that registers an async video
 * source type the vcam helper feeds with program frames.
 */
#include <obs.h>
#include <obs-module.h>
#include <stdio.h>

OBS_DECLARE_MODULE()

static const char* vcamSourceName(void* unused) {
    (void)unused;
    return "Syrudas program feed";
}

static void* vcamSourceCreate(obs_data_t* settings, obs_source_t* source) {
    (void)settings;
    return source; // priv == the source itself; nothing else needed
}

static void vcamSourceDestroy(void* data) {
    (void)data;
}

static struct obs_source_info vcamSourceInfo = {
    .id = "syrudas_vcam_source",
    .type = OBS_SOURCE_TYPE_INPUT,
    .output_flags = OBS_SOURCE_ASYNC_VIDEO,
    .get_name = vcamSourceName,
    .create = vcamSourceCreate,
    .destroy = vcamSourceDestroy,
};

bool obs_module_load(void) {
    obs_register_source(&vcamSourceInfo);
    return true;
}

void obs_module_unload(void) {}

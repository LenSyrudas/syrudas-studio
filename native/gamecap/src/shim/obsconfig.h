#pragma once
/* Minimal Windows stand-in for the CMake-generated obsconfig.h, so libobs
 * public headers compile without configuring the full OBS build. */
#define OBS_DATA_PATH "data/obs-studio"
#define OBS_PLUGIN_PATH "obs-plugins"
#define OBS_PLUGIN_DESTINATION "obs-plugins/64bit"
#define OBS_RELEASE_CANDIDATE 0
#define OBS_BETA 0

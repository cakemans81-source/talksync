#pragma once
#include <algorithm>

struct SavedVolume { float original; float lastApplied; };

inline bool VolumeStillOwned(float current, const SavedVolume& saved) {
    return current == saved.lastApplied;
}

inline float DuckVolume(const SavedVolume& saved, float scale) {
    return std::max(0.0f, std::min(1.0f, saved.original * scale));
}

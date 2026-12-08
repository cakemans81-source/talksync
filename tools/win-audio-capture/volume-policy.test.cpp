#include "volume-policy.h"
#include <cassert>
#include <iostream>

int main() {
    SavedVolume low{0.03f, 0.03f};
    float ducked = DuckVolume(low, 0.25f);
    assert(ducked == 0.0075f);
    low.lastApplied = ducked;
    assert(VolumeStillOwned(ducked, low));
    assert(low.original == 0.03f); // restore exact low setting
    assert(!VolumeStillOwned(0.5f, low)); // user's later change wins
    assert(!VolumeStillOwned(0.00751f, low)); // even a small change wins
    SavedVolume muted{0.0f, 0.0f};
    assert(DuckVolume(muted, 0.004f) == 0.0f);
    assert(VolumeStillOwned(0.0f, muted));
    assert(!VolumeStillOwned(0.00001f, muted));
    assert(DuckVolume(SavedVolume{1.0f, 1.0f}, 2.0f) == 1.0f);
    std::cout << "volume policy tests passed\n";
}

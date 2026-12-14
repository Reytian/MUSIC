// Draws the whole table, scaled, into a 135x240 portrait sprite with score and note loop.
#pragma once
#include <M5Cardputer.h>

namespace render {
void begin(M5Canvas &c);
void addLabel(float x, float y, int midi);
// screen: 0 = playing, 1 = start, 2 = paused, 3 = game over
void frame(float dt, int screen);
}  // namespace render

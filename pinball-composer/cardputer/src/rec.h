// Records the music to a 16-bit mono WAV on the Cardputer's microSD card (/pinball/rec_NNN.wav).
#pragma once

namespace rec {
bool toggle();        // start or stop; returns false if the card could not be used
void pump();          // call every frame: moves recorded audio to the file
bool active();
float seconds();
const char *message();  // short status for the screen ("" when nothing to say)
}  // namespace rec

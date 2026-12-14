// Looper synth for the Cardputer speaker: every hit plays a note and writes it into a
// two-bar loop; flippers write drums and set the tempo; missions store song sections.
#pragma once
#include <stdint.h>
#include "table.h"

namespace synth {

constexpr int STEPS = 32, TRACKS = 5, MAX_SECTIONS = 8;
enum Track { MEL, HARM, BASS, KICK, WOOD };
struct Cell { int8_t si; uint8_t vel; uint8_t life; bool locked; bool on; };

void begin();
// Handle a game event; returns the MIDI note it wrote (for the on-table label) or -1.
int handle(const pb::Event &e);
void setTension(float t);
void setInPlay(bool on);
void setPaused(bool on);
void setMuted(bool on);
bool muted();
void resetSong();
bool playSong();  // replay stored sections, then return to the live loop
bool songPlaying();
int currentStep();
const Cell (*liveLoop())[STEPS];
int bpm();
int midiOf(int8_t si);
void chargeTick(int k);  // plunger ratchet click, k = charge step
// recording tap for the SD recorder
void recSet(bool on);
int recPull(int16_t *dst);  // copies one block if ready, returns samples copied
uint32_t recDroppedBlocks();
int sampleRate();
int blockSize();

}  // namespace synth

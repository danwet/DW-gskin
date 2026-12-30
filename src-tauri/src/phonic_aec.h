#ifndef FOCUS_PHONIC_AEC_H
#define FOCUS_PHONIC_AEC_H
#include <stdint.h>
#include <stddef.h>
typedef struct FocusAEC FocusAEC;
typedef struct { double floor,gain; unsigned hold; } FocusNoiseGate;
void focus_noise_gate_reset(FocusNoiseGate *gate);
double focus_noise_gate_process(FocusNoiseGate *gate,int16_t samples[320],int confirmed_voice);
int focus_noise_gate_verify(void);
FocusAEC *focus_aec_new(void);
void focus_aec_free(FocusAEC *aec);
void focus_aec_reference(FocusAEC *aec,const int16_t *samples,size_t count,double seconds);
void focus_aec_process(FocusAEC *aec,const int16_t input[320],double seconds,int16_t output[320]);
// Local playback only: 1 exact correlated residual reduced, 2 independent near evidence, 0 unchanged/unknown.
int focus_aec_residual_echo(FocusAEC *aec,const int16_t input[320],double seconds,int16_t output[320]);
int focus_aec_residual_verify(void);
typedef struct { unsigned matched_frames, delay_ms; double attenuation_db, echo_gain, correlation; int clock_offset_ms, usable; } FocusAECCalibration;
void focus_aec_begin_calibration(FocusAEC *aec);
FocusAECCalibration focus_aec_finish_calibration(FocusAEC *aec);
void focus_aec_clear_reference(FocusAEC *aec);
int focus_aec_verify(void);
unsigned focus_aec_delay_ms(const FocusAEC *aec);
unsigned focus_aec_echo_only_frames(const FocusAEC *aec);
double focus_aec_live_gain(const FocusAEC *aec);
int focus_aec_stream_locked(const FocusAEC *aec);
#endif

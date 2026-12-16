use std::{mem::MaybeUninit, slice};

/// Apply a bank of anti-alias filters to interleaved float PCM.
///
/// # Safety
/// The caller owns aligned, contiguous buffers of the specified shapes. Input and
/// filters must remain immutable and output exclusively writable during the call.
#[no_mangle]
pub unsafe extern "C" fn nola_resample_f32(
    input: *const f32,
    padded_frames: usize,
    channels: usize,
    filters: *const f32,
    up: usize,
    down: usize,
    taps: usize,
    output: *mut MaybeUninit<f32>,
    frames: usize,
) -> bool {
    if input.is_null()
        || filters.is_null()
        || output.is_null()
        || channels == 0
        || up == 0
        || down == 0
        || taps == 0
        || padded_frames < taps
        || frames == 0
    {
        return false;
    }
    let Some(last) = (frames - 1).checked_mul(down) else {
        return false;
    };
    let limit = isize::MAX as usize / size_of::<f32>();
    if last / up > padded_frames - taps
        || padded_frames > limit / channels
        || frames > limit / channels
        || up > limit / taps
    {
        return false;
    }

    let input = unsafe { slice::from_raw_parts(input, padded_frames * channels) };
    let filters = unsafe { slice::from_raw_parts(filters, up * taps) };
    let output = unsafe { slice::from_raw_parts_mut(output, frames * channels) };
    for (frame, dest) in output.chunks_exact_mut(channels).enumerate() {
        let time = frame * down;
        let start = (time / up) * channels;
        let phase = (time % up) * taps;
        let kernel = &filters[phase..phase + taps];
        let samples = &input[start..start + taps * channels];
        for (channel, sample) in dest.iter_mut().enumerate() {
            let value = samples[channel..]
                .iter()
                .step_by(channels)
                .zip(kernel)
                .map(|(value, weight)| value * weight)
                .sum();
            sample.write(value);
        }
    }
    true
}

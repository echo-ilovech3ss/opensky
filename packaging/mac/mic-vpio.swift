import AudioToolbox
import CoreAudio
import Foundation

// Direct CoreAudio kAudioUnitSubType_VoiceProcessingIO capture.
// Engages macOS system-wide hardware Acoustic Echo Cancellation (AEC) so
// system audio (YouTube, Spotify, QuickTime, Opensky voice) is subtracted
// before 16kHz/24kHz mono Int16 PCM frames are emitted on stdout.

let targetRate: Double = CommandLine.arguments.count > 1
    ? (Double(CommandLine.arguments[1]) ?? 16000)
    : 16000
let frameSamples = Int(targetRate / 50.0) // 20ms chunks
let frameBytes = frameSamples * 2

func fail(_ msg: String, _ status: OSStatus = 0) -> Never {
    fputs("\(msg) (status=\(status))\n", stderr)
    fflush(stderr)
    exit(1)
}

var desc = AudioComponentDescription(
    componentType: kAudioUnitType_Output,
    componentSubType: kAudioUnitSubType_VoiceProcessingIO,
    componentManufacturer: kAudioUnitManufacturer_Apple,
    componentFlags: 0,
    componentFlagsMask: 0
)

guard let comp = AudioComponentFindNext(nil, &desc) else {
    fail("VoiceProcessingIO component not found")
}

var auOpt: AudioUnit?
var err = AudioComponentInstanceNew(comp, &auOpt)
guard err == noErr, let au = auOpt else {
    fail("AudioComponentInstanceNew failed", err)
}

var enableInput: UInt32 = 1
err = AudioUnitSetProperty(
    au,
    kAudioOutputUnitProperty_EnableIO,
    kAudioUnitScope_Input,
    1,
    &enableInput,
    UInt32(MemoryLayout<UInt32>.size)
)
if err != noErr { fail("EnableIO input failed", err) }

var enableOutput: UInt32 = 1
err = AudioUnitSetProperty(
    au,
    kAudioOutputUnitProperty_EnableIO,
    kAudioUnitScope_Output,
    0,
    &enableOutput,
    UInt32(MemoryLayout<UInt32>.size)
)
if err != noErr { fail("EnableIO output failed", err) }

// Enable VPIO echo cancellation & AGC, keep ducking minimal so background media stays audible.
var bypassVP: UInt32 = 0
AudioUnitSetProperty(
    au,
    kAUVoiceIOProperty_BypassVoiceProcessing,
    kAudioUnitScope_Global,
    0,
    &bypassVP,
    UInt32(MemoryLayout<UInt32>.size)
)
var enableAGC: UInt32 = 1
AudioUnitSetProperty(
    au,
    kAUVoiceIOProperty_VoiceProcessingEnableAGC,
    kAudioUnitScope_Global,
    0,
    &enableAGC,
    UInt32(MemoryLayout<UInt32>.size)
)

var asbd = AudioStreamBasicDescription(
    mSampleRate: targetRate,
    mFormatID: kAudioFormatLinearPCM,
    mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
    mBytesPerPacket: 2,
    mFramesPerPacket: 1,
    mBytesPerFrame: 2,
    mChannelsPerFrame: 1,
    mBitsPerChannel: 16,
    mReserved: 0
)

err = AudioUnitSetProperty(
    au,
    kAudioUnitProperty_StreamFormat,
    kAudioUnitScope_Output,
    1,
    &asbd,
    UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
)
if err != noErr { fail("Set input stream format failed", err) }

err = AudioUnitSetProperty(
    au,
    kAudioUnitProperty_StreamFormat,
    kAudioUnitScope_Input,
    0,
    &asbd,
    UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
)
if err != noErr { fail("Set output stream format failed", err) }

final class CaptureState {
    let au: AudioUnit
    let frameBytes: Int
    var pending = Data()
    var scratch = Data(count: 8192)
    let stdout = FileHandle.standardOutput

    init(au: AudioUnit, frameBytes: Int) {
        self.au = au
        self.frameBytes = frameBytes
        self.pending.reserveCapacity(frameBytes * 4)
    }
}

let state = CaptureState(au: au, frameBytes: frameBytes)
let refCon = Unmanaged.passUnretained(state).toOpaque()

// Silent output callback keeps VPIO's full-duplex AEC render loop active with zero sound emitted.
let outputCallback: AURenderCallback = { _, ioActionFlags, _, _, inNumberFrames, ioData in
    if let ioData = ioData {
        let abl = UnsafeMutableAudioBufferListPointer(ioData)
        for i in 0..<abl.count {
            if let ptr = abl[i].mData {
                memset(ptr, 0, Int(abl[i].mDataByteSize))
            }
        }
    }
    ioActionFlags.pointee.insert(.unitRenderAction_OutputIsSilence)
    return noErr
}

var outCB = AURenderCallbackStruct(inputProc: outputCallback, inputProcRefCon: nil)
err = AudioUnitSetProperty(
    au,
    kAudioUnitProperty_SetRenderCallback,
    kAudioUnitScope_Input,
    0,
    &outCB,
    UInt32(MemoryLayout<AURenderCallbackStruct>.size)
)
if err != noErr { fail("Set output render callback failed", err) }

let inputCallback: AURenderCallback = { inRefCon, ioActionFlags, inTimeStamp, inBusNumber, inNumberFrames, _ in
    let st = Unmanaged<CaptureState>.fromOpaque(inRefCon).takeUnretainedValue()
    let byteLen = Int(inNumberFrames) * 2
    if st.scratch.count < byteLen {
        st.scratch = Data(count: byteLen)
    }
    let status = st.scratch.withUnsafeMutableBytes { raw -> OSStatus in
        var bufferList = AudioBufferList(
            mNumberBuffers: 1,
            mBuffers: AudioBuffer(
                mNumberChannels: 1,
                mDataByteSize: UInt32(byteLen),
                mData: raw.baseAddress
            )
        )
        return AudioUnitRender(st.au, ioActionFlags, inTimeStamp, inBusNumber, inNumberFrames, &bufferList)
    }
    if status != noErr { return status }

    st.pending.append(st.scratch.prefix(byteLen))
    while st.pending.count >= st.frameBytes {
        let chunk = st.pending.prefix(st.frameBytes)
        st.pending.removeFirst(st.frameBytes)
        do {
            try st.stdout.write(contentsOf: chunk)
        } catch {
            exit(0)
        }
    }
    return noErr
}

var inCB = AURenderCallbackStruct(inputProc: inputCallback, inputProcRefCon: refCon)
err = AudioUnitSetProperty(
    au,
    kAudioOutputUnitProperty_SetInputCallback,
    kAudioUnitScope_Global,
    0,
    &inCB,
    UInt32(MemoryLayout<AURenderCallbackStruct>.size)
)
if err != noErr { fail("Set input callback failed", err) }

signal(SIGTERM) { _ in exit(0) }
signal(SIGINT) { _ in exit(0) }
signal(SIGPIPE, SIG_IGN)

if #available(macOS 14.0, *) {
    var ducking = AUVoiceIOOtherAudioDuckingConfiguration(
        mEnableAdvancedDucking: false,
        mDuckingLevel: .min
    )
    err = AudioUnitSetProperty(
        au,
        kAUVoiceIOProperty_OtherAudioDuckingConfiguration,
        kAudioUnitScope_Global,
        0,
        &ducking,
        UInt32(MemoryLayout<AUVoiceIOOtherAudioDuckingConfiguration>.size)
    )
    if err != noErr { fail("Set other audio ducking failed", err) }
}

err = AudioUnitInitialize(au)
if err != noErr { fail("AudioUnitInitialize failed", err) }

err = AudioOutputUnitStart(au)
if err != noErr { fail("AudioOutputUnitStart failed", err) }

fputs("READY rate=\(Int(targetRate))\n", stderr)
fflush(stderr)

RunLoop.main.run()

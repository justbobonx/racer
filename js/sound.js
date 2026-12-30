class rSound {
  constructor() {
    this.audioCtx = new AudioContext();
    this.masterVolume = getLocalStorage('racer_mvolume', .2, parseFloat);
    this.muted = getLocalStorage('racer_muted', 1, parseInt);
    this.masterGainNode = this.audioCtx.createGain();
    this.masterGainNode.connect(this.audioCtx.destination);
    this.masterGainNode.gain.value = this.masterVolume*this.muted;
    this.notes = new Map();
    this.glideRate = 0.01;
    this.quieted=1;
  }

  quiet(q){
    this.quieted=q;    
    this.masterGainNode.gain.value = this.masterVolume*this.muted * this.quieted;
  }
  
  mute(m){
    this.resume();
    this.muted = m!=undefined ? m : (this.muted+1)%2;
    localStorage.setItem('racer_muted', this.muted);
    this.masterGainNode.gain.value = this.masterVolume * this.muted * this.quieted;
  }
  
  // Start a note with a name and parameter struct
  startNote(name, params = {}) {  
    const { // Defaults
      type = 'sawtooth',
      length = 0.5,
      glideTime = 0.01, //less than framerate, so 0
      frequency = 440, // A4
      pan = 0,
      volume = .1,
      targetFrequency,
      targetVolume,
      noUpdate=false
    } = params;

    this.resume();
    if (this.notes.has(name)) {
      this.stopNote(name);
    }

    const oscillator = this.audioCtx.createOscillator();
    oscillator.type = type; 
    oscillator.frequency.value = frequency;
    
    const panner = this.audioCtx.createStereoPanner();
    panner.pan.value = pan;    
    
    const gainNode = this.audioCtx.createGain();
    gainNode.gain.value = volume;
    
    oscillator.connect(panner);
    panner.connect(gainNode);    
    gainNode.connect(this.masterGainNode);
    
    oscillator.start();

    // Store the note data
    const noteData = {
      name,
      oscillator,
      currentFrequency: frequency,
      targetFrequency: targetFrequency!=ud ? targetFrequency : frequency,
      volume: gainNode,
      currentVolume: volume,
      targetVolume: targetVolume!=ud ? targetVolume : volume,
      panner: panner,
      lastUpdate: this.audioCtx.currentTime,
      glideTime: glideTime,
      length: length,
      startTime: this.audioCtx.currentTime,
      noUpdate: noUpdate
    };

    this.notes.set(name, noteData);
    return noteData;
  }

  stopNote(name) {
    const note = this.notes.get(name);
    if (note) {
      try { note.oscillator.stop(); } catch (e) {}
      try { note.oscillator.disconnect(); } catch (e) {}
      if (note.osc2) {
        try { note.osc2.stop(); } catch (e) {}
        try { note.osc2.disconnect(); } catch (e) {}
      }
      if (note.osc2to1gain) {
        try { note.osc2to1gain.disconnect(); } catch (e) {}
      }
      this.notes.delete(name);
    }
  }

  setNote(name, pitch, vol, pan=1) {
    const note = this.notes.get(name);
    if (!note) return;
    note.targetFrequency = pitch;
    note.targetVolume = clamp(vol, 0, 1);
    note.panner.pan.setValueAtTime(pan, this.audioCtx.currentTime);   
  }

  update(deltaTimeSeconds) {    
    const currentTime = this.audioCtx.currentTime;

    this.notes.forEach((note, name) => {
      if(note.noUpdate){  return;  }
      if (note.length > 0 && (currentTime - note.startTime) >= note.length) {
        this.stopNote(name);
        return;
      }

      // Frequency glide
      const frequencyDiff = note.targetFrequency - note.currentFrequency;
      const freqStep = frequencyDiff * (deltaTimeSeconds / note.glideTime);
      note.currentFrequency += freqStep;
      if (Math.abs(frequencyDiff) < Math.abs(freqStep)) {
        note.currentFrequency = note.targetFrequency;
      }
      note.oscillator.frequency.setValueAtTime(note.currentFrequency, currentTime);      

      // Volume glide
      const volumeDiff = note.targetVolume - note.currentVolume;
      const volStep = volumeDiff * (deltaTimeSeconds / note.glideTime);
      note.currentVolume += volStep;
      if (Math.abs(volumeDiff) < Math.abs(volStep)) {
        note.currentVolume = note.targetVolume;
      }
      note.volume.gain.setValueAtTime(note.currentVolume, currentTime);

      note.lastUpdate = currentTime;
    });
  }

  stopAll() {
    this.notes.forEach((note) => {
      try { note.oscillator.stop(); } catch (e) {}
      try { note.oscillator.disconnect(); } catch (e) {}
      if (note.osc2) {
        try { note.osc2.stop(); } catch (e) {}
        try { note.osc2.disconnect(); } catch (e) {}
      }
      if (note.osc2to1gain) {
        try { note.osc2to1gain.disconnect(); } catch (e) {}
      }
    });
    this.notes.clear();
  }

  resume() {
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
  }
}


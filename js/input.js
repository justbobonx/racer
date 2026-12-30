/*
 * input.js
 *
 * Gamepad and keyboard input (Controller, KeyboardState, Controllers),
 * pulled out of bobs_completely_adequate_js_game_engine.js.
 */

class Controller {
  constructor() {
    this.gamepadId = null;
    this.index = 0;
    this.conOff = 0;
    this.jdz = 0.3;  // Joystick deadzone
    this.jdzi = 1 - this.jdz;  // Joystick inverse deadzone
    this.shdz = 0.1;  // Shoulder deadzone
    this.shdzi = .9 - this.shdz;  // Shoulder inverse deadzone
    this.joyPressThresh = 0.5;
    this.type = null;

    this.defaultState = {
      ljH: 0, ljV: 0, ljAngd: 0, ljAng: 0, ljHp: 0, ljVp: 0, lastLjH: 0, lastLjV: 0,
      rjH: 0, rjV: 0, rjAngd: 0, rjAng: 0, rjHp: 0, rjVp: 0, lastRjH: 0, lastRjV: 0,
      iUp: false, iUpP: false, iDown: false, iDownP: false, iLeft: false, iLeftP: false, iRight: false, iRightP: false,
      dirks_used: false, ljoy_used: false,
      irUp: false, irDown: false, irLeft: false, irRight: false, rdirks_used: false, rjoy_used: false,
      iDpUp: false, iDpUpP: false, iDpDown: false, iDpDownP: false, iDpLeft: false, iDpLeftP: false, iDpRight: false, iDpRightP: false,
      dp_used: false,
      iBtnA: false, iBtnAd: false, iBtnAr: false,
      iBtnB: false, iBtnBd: false, iBtnBr: false,
      iBtnX: false, iBtnXd: false, iBtnXr: false,
      iBtnY: false, iBtnYd: false, iBtnYr: false,
      iBtnSt: false, iBtnSl: false, iBtnSld: false,
      iBtnR: false, iBtnRd: false, iBtnRr: false,
      iBtnL: false, iBtnLd: false, iBtnLr: false,
      iBtnRsh: 0, iBtnLsh: 0,
      iBtnAny: false, iBtnAnyDir: false, iBtnAnyDirP: false,
      shiftd: false,
      keys: {}, lastKeys: {}, lastButtons: {}
    };

    Object.assign(this, this.defaultState);
  }

  kill_jl() {
    this.iBtnAnyDir = false;
    this.iBtnAnyDirP = false;
    this.ljH = this.ljV = this.ljHp = this.ljVp = 0;
    this.iUp = this.iUpP = this.iDown = this.iDownP = false;
    this.iLeft = this.iLeftP = this.iRight = this.iRightP = false;
    this.iDpUp = this.iDpUpP = this.iDpDown = this.iDpDownP = false;    
  }

  updateFromGamepad(gp) {
    this.type = 'gamepad';

    this.index = gp.index;
    this.gamepadId = gp.id;

    this.ljH = gp.axes[0];
    this.ljV = gp.axes[1];
    this.ljH = Math.abs(this.ljH) < this.jdz ? 0 : (Math.sign(this.ljH) * (Math.abs(this.ljH) - this.jdz) / this.jdzi);
    this.ljV = Math.abs(this.ljV) < this.jdz ? 0 : (Math.sign(this.ljV) * (Math.abs(this.ljV) - this.jdz) / this.jdzi);
    this.ljoy_used = Math.abs(this.ljH) > 0 || Math.abs(this.ljV) > 0;

    this.rjH = gp.axes[2];
    this.rjV = gp.axes[3];
    this.rjH = Math.abs(this.rjH) < this.jdz ? 0 : (Math.sign(this.rjH) * (Math.abs(this.rjH) - this.jdz) / this.jdzi);
    this.rjV = Math.abs(this.rjV) < this.jdz ? 0 : (Math.sign(this.rjV) * (Math.abs(this.rjV) - this.jdz) / this.jdzi);
    this.rjoy_used = Math.abs(this.rjH) > 0.1 || Math.abs(this.rjV) > 0.1;

    this.iUp = this.ljV < -this.joyPressThresh;
    this.iUpP = this.ljV < -this.joyPressThresh && this.lastLjV >= -this.joyPressThresh;
    this.iDown = this.ljV > this.joyPressThresh;
    this.iDownP = this.ljV > this.joyPressThresh && this.lastLjV <= this.joyPressThresh;
    this.iLeft = this.ljH < -this.joyPressThresh;
    this.iLeftP = this.ljH < -this.joyPressThresh && this.lastLjH >= -this.joyPressThresh;
    this.iRight = this.ljH > this.joyPressThresh;
    this.iRightP = this.ljH > this.joyPressThresh && this.lastLjH <= this.joyPressThresh;

    this.irUp = this.rjV < -this.joyPressThresh;
    this.irDown = this.rjV > this.joyPressThresh;
    this.irLeft = this.rjH < -this.joyPressThresh;
    this.irRight = this.rjH > this.joyPressThresh;

    // D-pad buttons (indices 12-15)
    this.iDpUp = gp.buttons[12].pressed;
    this.iDpUpP = gp.buttons[12].pressed && !this.lastButtons[12];
    this.iDpDown = gp.buttons[13].pressed;
    this.iDpDownP = gp.buttons[13].pressed && !this.lastButtons[13];
    this.iDpLeft = gp.buttons[14].pressed;
    this.iDpLeftP = gp.buttons[14].pressed && !this.lastButtons[14];
    this.iDpRight = gp.buttons[15].pressed;
    this.iDpRightP = gp.buttons[15].pressed && !this.lastButtons[15];
    this.dp_used = this.iDpUp || this.iDpDown || this.iDpLeft || this.iDpRight;
    this.lastButtons[12] = gp.buttons[12].pressed;
    this.lastButtons[13] = gp.buttons[13].pressed;
    this.lastButtons[14] = gp.buttons[14].pressed;
    this.lastButtons[15] = gp.buttons[15].pressed;

    this.updateButton(gp, "iBtnA", "iBtnAd", "iBtnAr", 0);
    this.updateButton(gp, "iBtnB", "iBtnBd", "iBtnBr", 1);
    this.updateButton(gp, "iBtnX", "iBtnXd", "iBtnXr", 2);
    this.updateButton(gp, "iBtnY", "iBtnYd", "iBtnYr", 3);
    this.updateButton(gp, "iBtnSt", "iBtnStd", null, 9);
    this.updateButton(gp, "iBtnSl", "iBtnSld", null, 8);
    this.updateButton(gp, "iBtnR", "iBtnRd", "iBtnRr", 5);
    this.updateButton(gp, "iBtnL", "iBtnLd", "iBtnLr", 4);

    // Update shoulder triggers (indices 6 and 7 are typically LT and RT)
    this.iBtnLsh = gp.buttons[6].value;  // Left trigger
    this.iBtnLsh = Math.abs(this.iBtnLsh) < this.shdz ? 0 : ((this.iBtnLsh - this.shdz) / this.shdzi);
    this.iBtnLsh = Math.max(0, Math.min(1, this.iBtnLsh));  // Clamp to 0-1

    this.iBtnRsh = gp.buttons[7].value;  // Right trigger
    this.iBtnRsh = Math.abs(this.iBtnRsh) < this.shdz ? 0 : ((this.iBtnRsh - this.shdz) / this.shdzi);
    this.iBtnRsh = Math.max(0, Math.min(1, this.iBtnRsh));  // Clamp to 0-1

    this.shiftd = gp.buttons[6].pressed;

    this.updateCommonState();
    this.processJoystick();
  }

  updateButton(input, pressKey, downKey, releaseKey, buttonIndex) {
    const btn = input.buttons[buttonIndex];
    const lastBtn = this.lastButtons[buttonIndex] || false;
    this[pressKey] = btn.pressed && !lastBtn;
    if (downKey) this[downKey] = btn.pressed;
    if (releaseKey) this[releaseKey] = !btn.pressed && lastBtn;
    this.lastButtons[buttonIndex] = btn.pressed;
  }

  updateFromKeyboard(kbState) {
    // Ctrl override keyboard
    if (kbState.isDown("Control")) {
      return;
    }

    this.type = 'keyboard';

    this.iUp = kbState.getKeyState("ArrowUp") === "down";
    this.iUpP = kbState.getKeyState("ArrowUp") === "press";
    this.iDown = kbState.getKeyState("ArrowDown") === "down";
    this.iDownP = kbState.getKeyState("ArrowDown") === "press";
    this.iLeft = kbState.getKeyState("ArrowLeft") === "down";
    this.iLeftP = kbState.getKeyState("ArrowLeft") === "press";
    this.iRight = kbState.getKeyState("ArrowRight") === "down";
    this.iRightP = kbState.getKeyState("ArrowRight") === "press";
    this.dirks_used = kbState.getKeyState("ArrowUp") !== "off" ||
                      kbState.getKeyState("ArrowDown") !== "off" ||
                      kbState.getKeyState("ArrowLeft") !== "off" ||
                      kbState.getKeyState("ArrowRight") !== "off";

    // D-pad mapped to WASD for keyboard
    this.iDpUp = kbState.getKeyState("w") === "down";
    this.iDpUpP = kbState.getKeyState("w") === "press";
    this.iDpDown = kbState.getKeyState("s") === "down";
    this.iDpDownP = kbState.getKeyState("s") === "press";
    this.iDpLeft = kbState.getKeyState("a") === "down";
    this.iDpLeftP = kbState.getKeyState("a") === "press";
    this.iDpRight = kbState.getKeyState("d") === "down";
    this.iDpRightP = kbState.getKeyState("d") === "press";
    this.dp_used = kbState.getKeyState("w") !== "off" ||
                   kbState.getKeyState("s") !== "off" ||
                   kbState.getKeyState("a") !== "off" ||
                   kbState.getKeyState("d") !== "off";

    this.irUp = kbState.getKeyState("Numpad8") === "down";
    this.irDown = kbState.getKeyState("Numpad2") === "down";
    this.irLeft = kbState.getKeyState("Numpad4") === "down";
    this.irRight = kbState.getKeyState("Numpad6") === "down";
    this.rdirks_used = kbState.getKeyState("Numpad8") !== "off" ||
                       kbState.getKeyState("Numpad2") !== "off" ||
                       kbState.getKeyState("Numpad4") !== "off" ||
                       kbState.getKeyState("Numpad6") !== "off";

    this.ljH = (kbState.getKeyState("ArrowRight") === "down" ? 1 : 0) -
               (kbState.getKeyState("ArrowLeft") === "down" ? 1 : 0);
    this.ljV = (kbState.getKeyState("ArrowDown") === "down" ? 1 : 0) -
               (kbState.getKeyState("ArrowUp") === "down" ? 1 : 0);
    this.ljoy_used = Math.abs(this.ljH) > 0 || Math.abs(this.ljV) > 0;

    this.rjH = (kbState.getKeyState("Numpad6") === "down" ? 1 : 0) -
               (kbState.getKeyState("Numpad4") === "down" ? 1 : 0);
    this.rjV = (kbState.getKeyState("Numpad2") === "down" ? 1 : 0) -
               (kbState.getKeyState("Numpad8") === "down" ? 1 : 0);
    this.rjoy_used = Math.abs(this.rjH) > 0 || Math.abs(this.rjV) > 0;

    this.updateButtonKb("iBtnA", "iBtnAd", "iBtnAr", "x", kbState);
    this.updateButtonKb("iBtnB", "iBtnBd", "iBtnBr", "c", kbState);
    this.updateButtonKb("iBtnX", "iBtnXd", "iBtnXr", "z", kbState);
    this.updateButtonKb("iBtnY", "iBtnYd", "iBtnYr", "s", kbState);
    this.updateButtonKb("iBtnSt", null, null, "v", kbState);
    this.updateButtonKb("iBtnSl", "iBtnSld", null, "f", kbState);
    this.updateButtonKb("iBtnR", "iBtnRd", "iBtnRr", "d", kbState);
    this.updateButtonKb("iBtnL", "iBtnLd", null, "a", kbState);

    // For keyboard, shoulder triggers to binary values (0 or 1)
    this.iBtnLsh = kbState.getKeyState("q") === "down" ? 1 : 0;  // Example: Q for left trigger
    this.iBtnRsh = kbState.getKeyState("e") === "down" ? 1 : 0;  // Example: E for right trigger

    this.shiftd = kbState.getKeyState("Shift") === "down";

    this.updateCommonState();
    this.processJoystick();
  }

  updateButtonKb(pressKey, downKey, releaseKey, key, kbState) {
    const state = kbState.getKeyState(key.toLowerCase());
    this[pressKey] = state === "press";
    if (downKey) this[downKey] = state === "down";
    if (releaseKey) this[releaseKey] = state === "release";
  }

  updateCommonState() {
    this.iBtnAny = this.iBtnA || this.iBtnB || this.iBtnX || this.iBtnY || this.iBtnSt || this.iBtnSl;
    this.iBtnAnyDirP = this.iUpP || this.iDownP || this.iLeftP || this.iRightP ||
                       this.iDpUpP || this.iDpDownP || this.iDpLeftP || this.iDpRightP;
    this.iBtnAnyDir = this.iUp || this.iDown || this.iLeft || this.iRight ||
                      this.iDpUp || this.iDpDown || this.iDpLeft || this.iDpRight;

    this.lastLjH = this.ljH;
    this.lastLjV = this.ljV;
    this.lastRjH = this.rjH;
    this.lastRjV = this.rjV;
  }

  pointDirection(x1, y1, x2, y2) {
    const rad = Math.atan2(y2 - y1, x2 - x1);
    let deg = rad * 180 / Math.PI;
    if (deg < 0) deg += 360;
    return deg;
  }

  processJoystick() {
    if (this.type === 'keyboard' && this.dirks_used) {
      const dirH = this.iRight - this.iLeft;
      const dirV = this.iDown - this.iUp;
      this.ljAngd = this.pointDirection(0, 0, dirH, dirV);
      this.ljAng = this.ljAngd * Math.PI / 180;
      this.ljHp = this.iRight ? Math.min(1, Math.abs(Math.cos(this.ljAng))) : Math.max(-1, -Math.abs(Math.cos(this.ljAng)));
      this.ljVp = this.iDown ? Math.min(1, Math.abs(Math.sin(this.ljAng))) : Math.max(-1, -Math.abs(Math.sin(this.ljAng)));
    } else if (this.type === 'gamepad' && this.ljoy_used) {
      this.ljAngd = this.pointDirection(0, 0, this.ljH, this.ljV);
      this.ljAng = this.ljAngd * Math.PI / 180;
      this.ljHp = this.ljH >= 0 ? Math.min(this.ljH, Math.abs(Math.cos(this.ljAng))) : Math.max(this.ljH, -Math.abs(Math.cos(this.ljAng)));
      this.ljVp = this.ljV >= 0 ? Math.min(this.ljV, Math.abs(Math.sin(this.ljAng))) : Math.max(this.ljV, -Math.abs(Math.sin(this.ljAng)));
    } else {
      this.ljHp = 0;
      this.ljVp = 0;
    }

    if (this.type === 'keyboard' && this.rdirks_used) {
      const dirH = this.irRight - this.irLeft;
      const dirV = this.irDown - this.irUp;
      this.rjAngd = this.pointDirection(0, 0, dirH, dirV);
      this.rjAng = this.rjAngd * Math.PI / 180;
      this.rjHp = this.irRight ? Math.min(1, Math.abs(Math.cos(this.rjAng))) : Math.max(-1, -Math.abs(Math.cos(this.rjAng)));
      this.rjVp = this.irDown ? Math.min(1, Math.abs(Math.sin(this.rjAng))) : Math.max(-1, -Math.abs(Math.sin(this.rjAng)));
    } else if (this.type === 'gamepad' && this.rjoy_used) {
      this.rjAngd = this.pointDirection(0, 0, this.rjH, this.rjV);
      this.rjAng = this.rjAngd * Math.PI / 180;
      this.rjHp = this.rjH >= 0 ? Math.min(this.rjH, Math.abs(Math.cos(this.rjAng))) : Math.max(this.rjH, -Math.abs(Math.cos(this.rjAng)));
      this.rjVp = this.rjV >= 0 ? Math.min(this.rjV, Math.abs(Math.sin(this.rjAng))) : Math.max(this.rjV, -Math.abs(Math.sin(this.rjAng)));
    } else {
      this.rjHp = 0;
      this.rjVp = 0;
    }
  }
}

class KeyboardState {
  constructor() {
    this.keyState = {};

    document.addEventListener("keydown", (e) => {
      if (this.keyState[e.key] === undefined) {
        this.keyState[e.key] = "press";
      }
    });

    document.addEventListener("keyup", (e) => {
      if (this.keyState[e.key] === "down") {
        this.keyState[e.key] = "release";
      }
    });
  }
  
  postUpdate() {
    for (const key in this.keyState) {
      if (this.keyState[key] === "press") {
        this.keyState[key] = "down";
      } else if (this.keyState[key] === "release") {
        delete this.keyState[key];
      }
    }
  }

  getKeyState(key) {
    return this.keyState[key] || "off";
  }
  
  isPress(key) {
    return this.keyState[key] == "press";
  }
  isDown(key) {
    return this.keyState[key] == "down" || this.keyState[key] == "press";
  }
  isRelease(key) {
    return this.keyState[key] == "release";
  }
}

class Controllers {
  constructor() {
    this.connectedControllers = new Map();
    this.keyboardController = new Controller(); 
    this.keyboardState = new KeyboardState();
  }

  update() {
    const gamepads = navigator.getGamepads();

    for (const gp of gamepads) {
      if (gp && gp.connected) {
        const gpIndex = gp.index;
        if (!this.connectedControllers.has(gpIndex)) {
          const controller = new Controller();
          this.connectedControllers.set(gpIndex, controller);
        }
        this.connectedControllers.get(gpIndex).updateFromGamepad(gp);
      }
    }

    for (const [index] of this.connectedControllers) {
      let stillConnected = false;
      for (const gp of gamepads) {
        if (gp && gp.index === index) {
          stillConnected = true;
          break;
        }
      }
      if (!stillConnected) {
        console.log(`Controller disconnected: ${index}`);
        this.connectedControllers.delete(index);
      }
    }
   
    this.keyboardController.updateFromKeyboard(this.keyboardState);
  }

  getController(index = 0) {
    const gamepadControllers = Array.from(this.connectedControllers.values());      
    if (index < 0 || index >= gamepadControllers.length) return this.keyboardController;    
    gamepadControllers.sort((a, b) => a.index - b.index);
    return gamepadControllers[index];
  }

  getKeyboardController() {
    return this.keyboardController;
  }

  getKeyboard() {
    return this.keyboardState;
  }
}

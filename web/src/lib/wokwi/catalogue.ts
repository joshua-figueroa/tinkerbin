export interface PartDrawing {
  type: string
  label: string
  /** Matches the names and part numbers of components this drawing stands for. */
  matches: RegExp
}

/** The choice for a part that has no drawing: a labelled box whose pins the user names. */
export const labelledBox = 'labelled-box'

/**
 * The part drawings a user can add, in the order names are tried against them. Specific parts come
 * before the general words they contain: "RGB LED" before "LED", "servo" before "motor".
 */
export const partDrawings: PartDrawing[] = [
  { type: 'wokwi-arduino-mega', label: 'Arduino Mega', matches: /\bmega\b|mega ?2560/i },
  { type: 'wokwi-nano-rp2040-connect', label: 'Arduino Nano RP2040 Connect', matches: /nano rp2040/i },
  { type: 'wokwi-arduino-nano', label: 'Arduino Nano', matches: /arduino nano(?! (33|esp32|every))/i },
  { type: 'wokwi-arduino-uno', label: 'Arduino Uno', matches: /\buno\b(?! r4)/i },
  { type: 'wokwi-esp32-devkit-v1', label: 'ESP32 DevKit V1', matches: /^(?!.*(\bnano\b|\bcam\b|expansion|shield|carrier)).*esp-?32(?![- ]?[schp]\d)/i },
  { type: 'wokwi-franzininho', label: 'Franzininho', matches: /franzininho/i },
  { type: 'wokwi-dht22', label: 'DHT22 temperature and humidity sensor', matches: /dht-?22|am2302/i },
  { type: 'wokwi-hc-sr04', label: 'HC-SR04 ultrasonic sensor', matches: /hc-?sr04|ultrasonic/i },
  { type: 'wokwi-pir-motion-sensor', label: 'PIR motion sensor', matches: /\bpir\b|hc-?sr501/i },
  { type: 'wokwi-photoresistor-sensor', label: 'Photoresistor module', matches: /photoresistor|\bldr\b/i },
  { type: 'wokwi-ntc-temperature-sensor', label: 'NTC temperature sensor', matches: /\bntc\b|thermistor/i },
  { type: 'wokwi-flame-sensor', label: 'Flame sensor', matches: /flame/i },
  { type: 'wokwi-gas-sensor', label: 'Gas sensor', matches: /\bmq-?\d+\b|gas sensor/i },
  { type: 'wokwi-heart-beat-sensor', label: 'Heart beat sensor', matches: /heart ?(beat|rate)|\bpulse sensor/i },
  { type: 'wokwi-big-sound-sensor', label: 'Big sound sensor', matches: /big sound|ky-?037/i },
  { type: 'wokwi-small-sound-sensor', label: 'Small sound sensor', matches: /small sound|ky-?038/i },
  { type: 'wokwi-tilt-switch', label: 'Tilt switch', matches: /\btilt\b/i },
  { type: 'wokwi-mpu6050', label: 'MPU6050 accelerometer and gyroscope', matches: /mpu-?6050|gy-?521/i },
  { type: 'wokwi-hx711', label: 'HX711 load cell amplifier', matches: /hx-?711/i },
  { type: 'wokwi-ds1307', label: 'DS1307 real-time clock', matches: /ds-?1307/i },
  { type: 'wokwi-microsd-card', label: 'microSD card module', matches: /micro ?sd/i },
  { type: 'wokwi-ir-receiver', label: 'IR receiver', matches: /\bir receiver|infrared receiver|vs1838/i },
  { type: 'wokwi-lcd2004', label: 'LCD 20×4', matches: /lcd ?-?2004|20 ?[x×] ?4\b.*lcd|lcd.*20 ?[x×] ?4\b/i },
  { type: 'wokwi-lcd1602', label: 'LCD 16×2', matches: /lcd ?-?1602|1602.*lcd|16 ?[x×] ?2\b.*lcd|lcd.*16 ?[x×] ?2\b/i },
  { type: 'wokwi-ssd1306', label: 'SSD1306 OLED display', matches: /ssd-?1306/i },
  { type: 'wokwi-ili9341', label: 'ILI9341 TFT display', matches: /ili-?9341/i },
  { type: 'wokwi-7segment', label: '7-segment display', matches: /(7|seven)[ -]?segment/i },
  { type: 'wokwi-neopixel-matrix', label: 'NeoPixel matrix', matches: /(neopixel|ws2812b?).*matrix/i },
  { type: 'wokwi-led-ring', label: 'NeoPixel ring', matches: /(neopixel|ws2812b?|led).*ring/i },
  { type: 'wokwi-neopixel', label: 'NeoPixel', matches: /neopixel|ws2812/i },
  { type: 'wokwi-led-bar-graph', label: 'LED bar graph', matches: /bar ?graph/i },
  { type: 'wokwi-rgb-led', label: 'RGB LED', matches: /\brgb\b.*\bled\b|\bled\b.*\brgb\b/i },
  { type: 'wokwi-led', label: 'LED', matches: /\bleds?\b(?!.*(driver|strip|matrix|display|module))/i },
  { type: 'wokwi-slide-potentiometer', label: 'Slide potentiometer', matches: /slide potentiometer|\bfader\b/i },
  { type: 'wokwi-potentiometer', label: 'Potentiometer', matches: /potentiometer|\btrimpot\b/i },
  { type: 'wokwi-resistor', label: 'Resistor', matches: /\bresistors?\b/i },
  { type: 'wokwi-pushbutton-6mm', label: 'Push button, 6 mm', matches: /6 ?mm.*(push ?button|tactile|button)|(push ?button|tactile|button).*6 ?mm|6 ?[x×] ?6/i },
  { type: 'wokwi-pushbutton', label: 'Push button', matches: /push[ -]?button|tactile|momentary/i },
  { type: 'wokwi-slide-switch', label: 'Slide switch', matches: /slide switch/i },
  { type: 'wokwi-dip-switch-8', label: 'DIP switch, 8 way', matches: /dip[ -]?switch/i },
  { type: 'wokwi-membrane-keypad', label: 'Membrane keypad', matches: /keypad/i },
  { type: 'wokwi-analog-joystick', label: 'Analogue joystick', matches: /joystick/i },
  { type: 'wokwi-ky-040', label: 'KY-040 rotary encoder', matches: /ky-?040|rotary encoder/i },
  { type: 'wokwi-rotary-dialer', label: 'Rotary dialler', matches: /rotary (phone|dial)/i },
  { type: 'wokwi-buzzer', label: 'Buzzer', matches: /buzzer/i },
  { type: 'wokwi-servo', label: 'Servo', matches: /\bservo\b|\bsg-?90\b|\bmg-?996r?\b/i },
  { type: 'wokwi-biaxial-stepper', label: 'Dual-shaft stepper motor', matches: /biaxial|dual[- ]shaft stepper/i },
  { type: 'wokwi-stepper-motor', label: 'Stepper motor', matches: /stepper motor|\bnema ?\d+/i },
  { type: 'wokwi-ks2e-m-dc5', label: 'KS2E-M-DC5 relay', matches: /ks2e/i },
]

/** Breadboards have no drawing in the library, but Wokwi knows them by these types. */
export const breadboards = [
  { type: 'wokwi-breadboard-half', label: 'Half breadboard' },
  { type: 'wokwi-breadboard', label: 'Full breadboard' },
]

/** The drawing that best fits a component, or a labelled box when none clearly does. */
export function guessDrawing(name: string, partNumber = ''): string {
  // The part number is the surer sign: names are often descriptions.
  for (const written of [partNumber, name]) {
    // Shops like to write "ESP32‑CAM" with hyphens that only look like "-".
    const text = written.replace(/[\u2010-\u2015\u2212]/g, '-')
    const match = text && partDrawings.find((drawing) => drawing.matches.test(text))
    if (match) return match.type
  }
  return labelledBox
}

const ledColour = /\b(red|green|blue|yellow|orange|white|purple|pink)\b/i
const resistance = /(\d+(?:\.\d+)?)\s*(k|m)?\s*(?:Ω|\u2126|ohms?\b|r\b)|(\d+(?:\.\d+)?)\s*(k|m)\b/i

/** Attributes that make a drawing look and connect like the named component. */
export function attributesFor(type: string, name: string): Record<string, string> {
  if (type === 'wokwi-led') {
    const colour = ledColour.exec(name)?.[1]
    return colour ? { color: colour.toLowerCase() } : {}
  }
  if (type === 'wokwi-resistor') {
    const match = resistance.exec(name)
    if (!match) return {}
    const unit = (match[2] ?? match[4] ?? '').toLowerCase()
    const multiplier = unit === 'k' ? 1000 : unit === 'm' ? 1_000_000 : 1
    return { value: String(Math.round(Number(match[1] ?? match[3]) * multiplier)) }
  }
  if ((type === 'wokwi-lcd1602' || type === 'wokwi-lcd2004') && /i2c|i²c/i.test(name)) return { pins: 'i2c' }
  return {}
}

import { expect, test } from 'vitest'
import { attributesFor, guessDrawing, labelledBox, partDrawings } from './catalogue'
import { hasDrawingFor, loadWokwiElements } from './elements'

test('every drawing on offer is in the bundled library, once', async () => {
  await loadWokwiElements()
  const types = partDrawings.map((drawing) => drawing.type)
  expect(types.filter((type) => !hasDrawingFor(type))).toEqual([])
  expect(new Set(types).size).toBe(types.length)
})

test.each([
  ['Arduino Uno R3', '', 'wokwi-arduino-uno'],
  ['Arduino Uno R4 WiFi', '', labelledBox],
  ['ELEGOO Mega 2560', '', 'wokwi-arduino-mega'],
  ['ESP32 dev board', '', 'wokwi-esp32-devkit-v1'],
  ['ESP32-CAM', '', labelledBox],
  ['ESP32\u2011CAM with OV2640 camera', 'ESP32-CAM', labelledBox],
  ['ESP32 Development Board', 'ESP32\u2011WROOM\u201132', 'wokwi-esp32-devkit-v1'],
  ['Arduino Nano ESP32', 'C44CF8', labelledBox],
  ['ESP32 Expansion Board', '', labelledBox],
  ['ESP32-S3 DevKit', '', labelledBox],
  ['Distance sensor', 'HC-SR04', 'wokwi-hc-sr04'],
  ['RGB LED 5mm', '', 'wokwi-rgb-led'],
  ['Red LED 5mm', '', 'wokwi-led'],
  ['LED strip driver', '', labelledBox],
  ['Resistor 220Ω', '', 'wokwi-resistor'],
  ['Photoresistor', '', 'wokwi-photoresistor-sensor'],
  ['Micro servo', 'SG90', 'wokwi-servo'],
  ['LCD 16x2 I2C', '', 'wokwi-lcd1602'],
  ['Capacitive soil moisture sensor', 'SEN0193', labelledBox],
])('%s %s is drawn as %s', (name, partNumber, type) => {
  expect(guessDrawing(name, partNumber)).toBe(type)
})

test.each([
  ['wokwi-led', 'Blue LED 5mm', { color: 'blue' }],
  ['wokwi-led', 'LED', {}],
  ['wokwi-resistor', 'Resistor 220Ω', { value: '220' }],
  ['wokwi-resistor', '4.7k resistor', { value: '4700' }],
  ['wokwi-resistor', 'Resistor 1M ohm', { value: '1000000' }],
  ['wokwi-resistor', 'Resistor pack', {}],
  ['wokwi-lcd1602', 'LCD 16x2 I2C', { pins: 'i2c' }],
  ['wokwi-buzzer', 'Red buzzer', {}],
])('%s for "%s" gets %o', (type, name, attributes) => {
  expect(attributesFor(type, name)).toEqual(attributes)
})

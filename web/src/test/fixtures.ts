import type { Component, ComponentDrawing, Project, ProjectPart } from '@/api/types'

/** `stock` defaults to the whole `quantity` in drawer B1. */
export function makeComponent(overrides: Partial<Component> = {}): Component {
  const quantity = overrides.quantity ?? 12
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Ultrasonic distance sensor',
    category: 'sensor',
    manufacturer: 'Elecfreaks',
    part_number: 'HC-SR04',
    quantity,
    stock: [{ location: 'B1', quantity }],
    specs: {},
    notes: '',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  }
}

export function makeDrawing(overrides: Partial<ComponentDrawing> = {}): ComponentDrawing {
  return {
    component_id: '11111111-1111-4111-8111-111111111111',
    title: 'HC-SR04 Ultrasonic Distance Sensor',
    source: 'library',
    width: 170,
    height: 90,
    pins: [{ name: 'VCC', x: 60, y: 85 }, { name: 'GND', x: 90, y: 85 }],
    created_at: '2026-12-29T10:00:00Z',
    ...overrides,
  }
}

export function makeProjectPart(overrides: Partial<ProjectPart> = {}): ProjectPart {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    component_id: '11111111-1111-4111-8111-111111111111',
    name: 'Ultrasonic distance sensor',
    category: 'sensor',
    quantity_needed: 2,
    quantity_taken: 0,
    taken_from: [],
    in_stock: 12,
    short: 0,
    ...overrides,
  }
}

export function makePurchase(overrides: Partial<ProjectPart> = {}): ProjectPart {
  return makeProjectPart({
    id: '44444444-4444-4444-8444-444444444444',
    component_id: null,
    name: 'Piezo buzzer',
    category: null,
    quantity_needed: 1,
    in_stock: null,
    ...overrides,
  })
}

export function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Parking sensor',
    description: 'Beeps faster as the car gets closer.',
    difficulty: 'beginner',
    status: 'planned',
    notes: '',
    diagram: null,
    code: '',
    code_filename: 'sketch.ino',
    wiring_from_ai_draft: false,
    code_from_ai_draft: false,
    version: 3,
    parts: [makeProjectPart(), makePurchase()],
    created_at: '2026-12-20T10:00:00Z',
    updated_at: '2026-12-20T10:00:00Z',
    ...overrides,
  }
}

import type { Component } from '@/api/types'

export function makeComponent(overrides: Partial<Component> = {}): Component {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Ultrasonic distance sensor',
    category: 'sensor',
    manufacturer: 'Elecfreaks',
    part_number: 'HC-SR04',
    quantity: 12,
    location: 'B1',
    specs: {},
    notes: '',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  }
}

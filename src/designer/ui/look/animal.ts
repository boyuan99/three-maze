// Whose eyes the drawings of a pattern stand for: the species, and where the pattern is thought to be.
// It is a setting of the person at the desk, not of the experiment, so it is remembered here
// (localStorage) and shared by every sheet and dialog that shows a limit.
import { reactive, watch } from 'vue'
import { pageStorage } from '../storage.ts'
import { PLACES, SPECIES } from './seen.ts'
import type { Place, Species } from './seen.ts'

interface Animal {
  species: Species['id']
  /** null: as the surface suggests (a floor, a panel, a wall). */
  place: Place['id'] | null
}

export const ANIMAL_KEY = 'three-maze-designer-animal-1'

export function readAnimal(storage: Pick<Storage, 'getItem'>): Animal {
  try {
    const kept = JSON.parse(storage.getItem(ANIMAL_KEY) ?? 'null') as Partial<Animal> | null
    return {
      species: SPECIES.some(s => s.id === kept?.species) ? kept!.species! : 'mouse',
      place: PLACES.some(p => p.id === kept?.place) ? kept!.place! : null,
    }
  } catch {
    return { species: 'mouse', place: null }
  }
}

export function writeAnimal(animal: Animal, storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(ANIMAL_KEY, JSON.stringify({ species: animal.species, place: animal.place }))
  } catch {
    // a full or blocked storage forgets the choice at the end of the session, nothing else
  }
}

let shared: Animal | null = null

/** The one setting of the page. */
export function useAnimal(): Animal {
  if (!shared) {
    shared = reactive(readAnimal(pageStorage()))
    watch(shared, now => writeAnimal(now, pageStorage()))
  }
  return shared
}

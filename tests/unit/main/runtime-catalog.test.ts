import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runtimePackageSchema, runtimeRecipeSchema } from '../../../src/shared/compute'

describe('shipped component catalogs', () => {
  it('validates every downloadable combination, including artifact checksums', () => {
    const recipes = JSON.parse(readFileSync(resolve('build/runtime-recipes.json'), 'utf8')).recipes
    const packages = JSON.parse(readFileSync(resolve('build/runtime-catalog.json'), 'utf8')).packages
    expect(recipes.length).toBe(128)
    expect(packages.length).toBe(22)
    for (const recipe of recipes) runtimeRecipeSchema.parse(recipe)
    for (const item of packages) runtimePackageSchema.parse(item)
    expect(new Set(recipes.map((r: { id: string }) => r.id)).size).toBe(recipes.length)
    for (const recipe of recipes as { torchVersion: string; requirements: string[] }[]) {
      expect(recipe.requirements).toContain('librosa==1.0.0')
      if (Number(recipe.torchVersion.split('.')[1]) >= 10) {
        expect(recipe.requirements).toContain('compressed-tensors==0.19.0')
      }
    }
    expect(packages.flatMap((p: { companions?: unknown[] }) => p.companions ?? [])).toHaveLength(6)
  })
})

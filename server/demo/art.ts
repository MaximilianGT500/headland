import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodePng } from '../png.ts'
import { zipParts, type Packing } from '../zip.ts'
import { REGISTRIES } from './game.ts'

type Tone = [dark: string, middle: string, light: string, accent?: string]

const WIDE = 24
const SIDE = 48
const FINE = 4

const WOOD: Tone = ['5b3a1e', '8a5a2f', 'b98249']
const STONE: Tone = ['55585f', '7f838b', 'aab0b8']
const IRON: Tone = ['8a9099', 'c3c9d1', 'f1f4f8']
const GOLD: Tone = ['b4720f', 'eab42c', 'ffe68a']
const DIAMOND: Tone = ['1b8f96', '4bd0d2', 'b4f7f2']
const NETHERITE: Tone = ['2a262d', '4b454f', '777079']
const COPPER: Tone = ['8e4526', 'cf7348', 'f2ab82']
const LEATHER: Tone = ['5e3320', '96573a', 'c78660']
const withAccent = ([dark, middle, light]: Tone, accent: string): Tone => [dark, middle, light, accent]
const MATERIAL: Record<string, Tone> = {
  wooden: WOOD,
  stone: STONE,
  iron: IRON,
  golden: GOLD,
  diamond: DIAMOND,
  netherite: NETHERITE,
  leather: LEATHER,
  turtle: ['2c6b3b', '4c9d56', '94d68b'],
}

const HANDLE = 'w 3,19.5 14.5,8 16,9.5 4.5,21|W 3,19.5 14.5,8 15.2,8.7 3.7,20.2'
const SHAPES: Record<string, string> = {
  sword:
    'b 7.5,13.5 17.5,3.5 21,3 20.5,6.5 10.5,16.5|c 7.5,13.5 17.5,3.5 21,3 9,15|a 4,12.5 5.5,11 13,18.5 11.5,20|w 2.5,19.5 7,15 9,17 4.5,21.5',
  pickaxe: `${HANDLE}|b 7,4.5 12.5,2.5 18,6 21.5,11.5 19.5,17 18.5,11.5 15,8.5 12.5,5.5|c 7,4.5 12.5,2.5 18,6 17,7 12,4`,
  axe: `${HANDLE}|b 9.5,7 14,2.5 21.5,10 18,14 15,11.5 12.5,11.5|c 9.5,7 14,2.5 15.5,4 11,8.5`,
  shovel: 'w 3,19.5 12,10.5 13.5,12 4.5,21|b 11.5,9.5 14.5,4.5 20.5,3.5 19.5,9.5 14.5,12.5|c 11.5,9.5 14.5,4.5 20.5,3.5 13,11',
  hoe: `${HANDLE}|b 8.5,5.5 13,2.5 20,8.5 18,11 14,7.5 10.5,8|c 8.5,5.5 13,2.5 14.5,3.8 10,7`,
  helmet:
    'b 3.5,15 3.5,9.5 7,5 12,3.5 17,5 20.5,9.5 20.5,15 16.5,15 16.5,11 7.5,11 7.5,15|c 7,5 12,3.5 17,5 18.5,7.5 5.5,7.5|a 7.5,11 16.5,11 16.5,12.5 7.5,12.5',
  chestplate:
    'b 2.5,5.5 8,3 10,6 14,6 16,3 21.5,5.5 21.5,12 17.5,12 17.5,20.5 6.5,20.5 6.5,12 2.5,12|c 8,3 10,6 14,6 16,3 18,4 14.5,9 9.5,9 6,4|a 6.5,17.5 17.5,17.5 17.5,20.5 6.5,20.5',
  leggings:
    'b 5.5,3 18.5,3 19.5,21 14,21 12,9 10,21 4.5,21|c 5.5,3 18.5,3 18.8,6.5 5.2,6.5|a 4.5,18 10.3,18 10,21 4.5,21|a 13.7,18 19.5,18 19.5,21 14,21',
  boots:
    'b 3.5,5 9,5 9,13 11,15.5 11,19 2.5,19 2.5,14|b 13,5 18.5,5 18.5,13 20.5,15.5 20.5,19 12,19 12,14|a 2.5,17 11,17 11,19 2.5,19|a 12,17 20.5,17 20.5,19 12,19|c 3.5,5 9,5 9,7.5 3.5,7.5|c 13,5 18.5,5 18.5,7.5 13,7.5',
  ingot: 'c 8,7.5 20,7.5 17,12 4,12|b 4,12 17,12 18.5,17.5 2,17.5|a 17,12 20,7.5 22,13 18.5,17.5',
  nugget: 'b 7,11 11,7 16,8.5 17,13 13,17 8,15.5|c 7,11 11,7 16,8.5 11,11.5',
  gem: 'b 7,4 17,4 21.5,9.5 12,21 2.5,9.5|c 7,4 12,4 9,9.5 2.5,9.5|c 12,4 17,4 15,9.5 9,9.5|a 15,9.5 21.5,9.5 12,21|b 9,9.5 15,9.5 12,21',
  shard: 'b 9,3 13,8 12,20 8,21 6,9|c 9,3 10,8.5 8,21 6,9|a 14,9 17,6 19,12 16,20 13,20|c 14,9 17,6 16,13 13,20',
  lump: 'b 4,11 8,5 14.5,4 20,9 19.5,16 13,20.5 6,18.5 3,14.5|c 4,11 8,5 14.5,4 11,9.5|a 19.5,16 13,20.5 6,18.5 13.5,15.5',
  dust: 'a 2.5,18.5 7,13 12,9.5 17,13 21.5,18.5|b 4.5,18.5 8.5,13.5 12,11 15,14 13,18.5|c 9,9 10.5,7.5 12,9 10.5,10.5|c 15,7.5 16,6.5 17,7.5 16,8.5|b 6,10.5 7,9.5 8,10.5 7,11.5',
  ball: 'o12,12,8.5,8.5 b|o9.5,9.5,4.5,4.5 c|o14.5,15.5,2,2 a',
  stick: 'b 4,18.5 17.5,5 19,6.5 5.5,20|c 4,18.5 17.5,5 18.2,5.7 4.7,19.2',
  string: 'c 4,7 8,4 13,5 16,9 13,13 9,14 8,17 11,19 17,18 17,19.5 11,20.5 6.5,18 7.5,13 12,11.5 14,9 12,6.5 8.5,5.7 5,8.3',
  feather: 'b 5,19.5 7,12 13,5.5 20,3.5 18,10 12,16.5|c 5,19.5 7,12 13,5.5 20,3.5|a 3.5,21 5,19.5 8,16.5 9,17.5 4.5,21.5',
  leather: 'b 5,6 9,4 12,6.5 15,4 19,6 18,12 20,17.5 15.5,19 12,17.5 8.5,19 4,17.5 6,12|c 5,6 9,4 12,6.5 15,4 19,6 12,10',
  paper: 'b 5,4 19,3 20,19 6,21|c 5,4 19,3 19.3,8 5.3,9|a 8,11 17,10.3 17,11.3 8,12|a 8,14 17,13.3 17,14.3 8,15',
  book: 'a 4,6 18,4 20,18 6,20.5|b 4,6 18,4 19.5,15 5.5,17.5|c 6,17 19,15 19.5,17 6.5,19|d 9,8.5 14,7.8 14.4,10.5 9.4,11.2',
  bottle:
    'W 10,3 14,3 14,5.5 10,5.5|e 10,5.5 14,5.5 14,8 18.5,12.5 18,19 15,21 9,21 6,19 5.5,12.5 10,8|b 6.5,13 17.5,13 17.2,18.5 14.6,20 9.4,20 6.8,18.5|c 8,14.5 9.5,14.5 9.5,18 8,18',
  bucket: 'b 3.5,7 20.5,7 17.5,20.5 6.5,20.5|a 14.5,7 20.5,7 17.5,20.5 13.5,20.5|o12,7,8.5,2.5 c|o12,7,7,1.7 d',
  meat: 'a 3.5,11 8,5.5 15,4 20.5,8 20,14 14,19.5 7,19 3.5,15|b 4.5,11 8.5,6.5 15,5 19.5,8.5 19,13 13.5,18 7.5,17.5 4.5,14.5|c 12,8 15.5,7.5 17,10 14,12 11,11',
  drumstick: 'b 9,4 16,3 20.5,8 19,14 13,16.5 8,12.5|c 9,4 16,3 17,6.5 11,9.5|i 8,12.5 11,15.5 6,19.5 6,21.5 3.5,21 2.5,18.5 4.5,18',
  fish: 'b 3,12 8,7 15,7 19,11 22,7.5 22,17 19,13.5 15,17 8,17|c 3,12 8,7 15,7 12,11|k 6,10.5 7.5,10.5 7.5,12 6,12|a 11,13.5 15,13.5 13,16.5',
  carrot: 'b 4,20 7,12 12,7.5 16.5,12 12,17|c 4,20 7,12 12,7.5 9.5,13|g 12,7.5 14,3 16,6.5 20.5,5 18,8.5 21,11 16.5,12',
  tuber:
    'b 4,14 7,8 14,5 19.5,8 20,13 15,18.5 8,19.5|c 4,14 7,8 14,5 12,10|a 14,12 15.5,12 15.5,13.5 14,13.5|a 9,15 10.5,15 10.5,16.5 9,16.5',
  beet: 'b 5,14 8,9.5 14,9 18,13 16,18.5 11,20 10,22 8.5,19.5|c 5,14 8,9.5 14,9 9.5,14|g 12,9 11,3 14,5 18,3 15.5,9.5',
  wheat:
    'b 11,21 11,9 13,9 13,21|c 12,2 14.5,5.5 12,9 9.5,5.5|b 8,6 11,9 10.5,12.5 7.5,9.5|b 16,6 13,9 13.5,12.5 16.5,9.5|c 7.5,11 10.5,13.5 10.5,17 7,14.5|c 16.5,11 13.5,13.5 13.5,17 17,14.5',
  seeds:
    'b 5,8 8,6 9,9.5 6,11|c 12,5 15,5.5 14.5,9 11.5,8|b 16.5,10 19.5,11 18,14 15.5,13|c 8,13 11,12.5 11.5,16 8.5,16.5|b 13,16 16,16.5 15.5,20 12.5,19',
  slice:
    'g 3,9 21,9 18.5,16 12,20 5.5,16|c 4.5,9 19.5,9 17.5,14.5 12,18 6.5,14.5|b 5.5,9 18.5,9 16.5,13.8 12,16.7 7.5,13.8|k 9,10.5 10,10.5 10,12 9,12|k 14,10.5 15,10.5 15,12 14,12|k 11.5,13 12.5,13 12.5,14.5 11.5,14.5',
  pie: 'a 3,11 21,11 18.5,18.5 5.5,18.5|b 3,11 6.5,6.5 12,5 17.5,6.5 21,11|c 6.5,6.5 12,5 17.5,6.5 12,8.5',
  cookie: 'o12,12,9,9 b|o11,11,6.5,6.5 c|k 8,8 10,8 10,10 8,10|k 14,9 16,9 16,11 14,11|k 10,14 12,14 12,16 10,16',
  apple:
    'b 5,10 8.5,6.5 12,8 15.5,6.5 19.5,10 18.5,16.5 14.5,20.5 9.5,20.5 5.5,16.5|c 5,10 8.5,6.5 12,8 8.5,13|w 11.5,8 12.5,3 14,3.5 13,8|g 13.5,5.5 17.5,3 18,6',
  bread:
    'b 2.5,14 6,8.5 13,6 19.5,7.5 21.5,12 18,16.5 10,18.5 4,18|c 2.5,14 6,8.5 13,6 19.5,7.5 12,10.5|a 8,10 10,9 11.5,13.5 9.5,14.5|a 13,8.5 15,8 16.5,12.5 14.5,13.5',
  egg: 'o12,13,6.5,8 b|o10.5,10.5,3.5,4.5 c',
  berries: 'o8,14,4,4 b|o15.5,12.5,4,4 b|o12,18,3.5,3.5 a|o7,12.8,1.5,1.5 c|o14.5,11.3,1.5,1.5 c|g 8,10 12,4 16,8.5 12.5,7',
  bow: 'w 6,20 5,12 8,6 14,3 20,4 20,6 14.5,5.2 9.5,7.5 7.3,12.5 8,19.5|i 7,19.5 19.5,5 20,5.5 7.5,20',
  crossbow: 'w 4,20 16,8 18,10 6,22|b 5,6 10,4 17,7 20,14 18,19 16.5,14 14,10.5 9.5,7.5|i 5.5,6.5 18,18.5 17.5,19 5,7',
  arrow: 'w 5,17.5 16,6.5 17.5,8 6.5,19|b 14.5,5.5 21,3 18.5,9.5|c 3,17 6,16 8,18 7,21 5.5,18.5',
  trident:
    'a 3,20 13,10 14.5,11.5 4.5,21.5|b 11,7 13,5 19,11 17,13|c 17,3 21,3 21,7 15,9|b 11,3 13.5,3 13.5,8 11,7|b 21,11 21,13.5 16.5,13.5 17,11',
  mace: 'w 3,19.5 12,10.5 13.5,12 4.5,21|b 10.5,8 14,3.5 20.5,4 20.5,10 16,13.5|c 10.5,8 14,3.5 20.5,4 13.5,10|a 12.5,5.5 14,3 15.5,5|a 18.5,8.5 21,10 18.5,11',
  shield: 'w 4,4 20,4 20,12 12,21.5 4,12|W 5.5,5.5 12,5.5 12,19 5.5,11.5|b 11,4 13,4 13,20.5 12,21.5 11,20.5',
  rod: 'w 3,20 18,4 19.5,5 4.5,21.5|i 18.5,4.5 20.5,5 20.5,16 19.5,16 19.5,6|b 18.5,15.5 21.5,15.5 20,19.5',
  shears: 'b 5,5 7,4 15,13 13,14.5|c 19,5 17,4 9,13 11,14.5|o8,17,3.5,3.5 a|o16,17,3.5,3.5 a|o8,17,1.7,1.7 .|o16,17,1.7,1.7 .',
  lighter: 'b 4,8 9,4 10,7 7,10 8,15 12,17 10,20 5,17|k 13,9 18,8 21,12 19,18 14,18|c 13,9 18,8 16,12',
  compass: 'o12,12,9.5,9.5 b|o12,12,7.5,7.5 d|r 12,5 14,12 10,12|c 10,12 14,12 12,19',
  clock: 'o12,12,9.5,9.5 b|o12,12,7.5,7.5 c|k 11.3,6 12.7,6 12.7,13 11.3,13|k 11.5,11.5 16.5,13.5 16,14.8 11.3,13',
  spyglass: 'b 3,17 6,14 10,18 7,21|a 7,13.5 13,7.5 16.5,11 10.5,17|c 13,8 17,3 21,7 16,11',
  map: 'b 3,5 9,3.5 15,5 21,3.5 21,19 15,20.5 9,19 3,20.5|c 9,3.5 15,5 15,20.5 9,19|g 5,8 8,7 8,12 5,14|d 16.5,11 19.5,9.5 19.5,15 16.5,16.5',
  tag: 'b 4,12 10,6 20,6 20,18 10,18|c 4,12 10,6 20,6 20,8 10.5,8.5|o9,12,1.7,1.7 k',
  lead: 'b 5,6 9,4 14,5 15,9 12,12 7,11 5,14 7,18 14,19.5 20,16 20,18 14,21 6,19.5 3,14 5.5,9.5 11,10 12.5,8 11,6.5 7,7',
  saddle:
    'b 3,8 7,5 12,7 17,4 21,6 19,12 13,14 7,13|c 3,8 7,5 12,7 17,4 12,10|a 9,13 11.5,13.5 11.5,19 9,19|b 7.5,18 13,18 13,20.5 7.5,20.5',
  elytra: 'b 11,4 11,13 8,20 3,20.5 3,10 6,4.5|b 13,4 13,13 16,20 21,20.5 21,10 18,4.5|c 11,4 6,4.5 3,10 8,9|c 13,4 18,4.5 21,10 16,9',
  rocket: 'b 9,7 15,7 15,17 9,17|c 9,7 11,7 11,17 9,17|r 12,2.5 15.5,7 8.5,7|w 11.5,17 12.5,17 12.5,22 11.5,22|d 9,11 15,11 15,13 9,13',
  totem:
    'b 8,3 16,3 17,8 21,9 19,12.5 16,12 15,21 9,21 8,12 5,12.5 3,9 7,8|c 8,3 16,3 16.5,6 7.5,6|g 9,6.8 11,6.8 11,8.3 9,8.3|g 13,6.8 15,6.8 15,8.3 13,8.3|a 9,16 15,16 14.8,18 9.2,18',
  pearl: 'o12,12,8.5,8.5 a|o12,12,6.5,6.5 b|o9.5,9.5,3,3 c',
  eye: 'o12,12,8.5,8.5 b|o12,12,5.5,5.5 c|k 11,8 13,8 13.5,12 13,16 11,16 10.5,12',
  star: 'c 12,2 14.5,9.5 22,12 14.5,14.5 12,22 9.5,14.5 2,12 9.5,9.5|b 12,2 14.5,9.5 22,12 12,12|b 12,12 12,22 9.5,14.5 2,12',
  tear: 'b 12,3 17.5,12 17,17 12,20.5 7,17 6.5,12|c 12,3 10.5,16 7,17 6.5,12',
  bone: 'b 5,16 15,6 18,9 8,19|c 5,16 15,6 16,7 6,17|o17,5.5,2.5,2.5 b|o19,8,2.5,2.5 b|o4.5,16.5,2.5,2.5 b|o7,19.5,2.5,2.5 b',
  cane: 'b 6,21 6,6 8.5,4 8.5,21|c 11,21 11,3 13.5,3 13.5,21|b 16,21 16,7 18.5,5 18.5,21|a 6,11 8.5,11 8.5,12 6,12|a 11,9 13.5,9 13.5,10 11,10|a 16,13 18.5,13 18.5,14 16,14',
  sprout: 'w 11,21 11,12 13,12 13,21|b 12,13 5,13 3.5,8 9,6 12,2.5 15,6 20.5,8 19,13|c 12,10 6,9.5 9,6 12,2.5',
  frame: 'w 3,3 21,3 21,21 3,21|b 5.5,5.5 18.5,5.5 18.5,18.5 5.5,18.5|c 5.5,15 9.5,10 13,14 15.5,11.5 18.5,15.5 18.5,18.5 5.5,18.5',
  stand: 'w 11,3 13,3 13,18 11,18|w 6,6.5 18,6.5 18,8.5 6,8.5|b 5,18 19,18 21,21 3,21|c 5,18 19,18 19.5,19 4.5,19',
  cart: 'b 2.5,8 21.5,8 19.5,17 4.5,17|a 5,8 19,8 18,11 6,11|c 2.5,8 5,8 6.5,17 4.5,17|o8,18.5,2.5,2.5 k|o16,18.5,2.5,2.5 k',
  torch: 'w 10.5,9.5 13.5,9.5 13,21.5 11,21.5|d 9.5,9.5 9,6 12,2.5 15,6 14.5,9.5|c 10.8,9.5 12,5 13.2,9.5',
  lantern:
    'k 10,2.5 14,2.5 14,5 10,5|b 6.5,6 17.5,6 18.5,19 5.5,19|d 8.5,8.5 15.5,8.5 16,16.5 8,16.5|c 10.5,10.5 13.5,10.5 13.5,15 10.5,15|a 5,19 19,19 19,21 5,21',
  ladder:
    'w 5,2.5 7.5,2.5 7.5,21.5 5,21.5|w 16.5,2.5 19,2.5 19,21.5 16.5,21.5|W 7.5,5 16.5,5 16.5,7 7.5,7|W 7.5,11 16.5,11 16.5,13 7.5,13|W 7.5,17 16.5,17 16.5,19 7.5,19',
  door: 'w 6,2 18,2 18,22 6,22|W 7.5,3.5 11.3,3.5 11.3,9 7.5,9|W 12.7,3.5 16.5,3.5 16.5,9 12.7,9|W 7.5,12 16.5,12 16.5,20.5 7.5,20.5|o15.3,11,1,1 k',
  rail: 'w 4,4 20,4 20,6.5 4,6.5|w 4,10.7 20,10.7 20,13.2 4,13.2|w 4,17.5 20,17.5 20,20 4,20|b 6,2 8.5,2 8.5,22 6,22|b 15.5,2 18,2 18,22 15.5,22|d 11,2 13,2 13,22 11,22',
  hopper: 'b 3,4 21,4 20,12 15,15 14,21 10,21 9,15 4,12|a 5,5.5 19,5.5 18,8.5 6,8.5|c 3,4 5,4 6,12.5 4,12',
  wire: 'b 3,10.5 9,10.5 10.5,4 13.5,4 13,10.5 21,10.5 21,13.5 14,13.5 13,20 10,20 10.5,13.5 3,13.5|c 5,11.5 19,11.5 19,12.5 5,12.5',
  plate: 'a 2.5,11 21.5,11 21.5,19 2.5,19|c 2.5,11 5,7 19,7 21.5,11|r 7,3.5 9.5,3.5 9.5,9 7,9|r 14.5,3.5 17,3.5 17,9 14.5,9',
  lever: 'b 6,16 18,16 20,21 4,21|c 6,16 18,16 18.5,17.5 5.5,17.5|w 11,16.5 15.5,4 17.5,5 13.5,17|W 15,3 18.5,3.5 18,6 14.6,5.3',
  cauldron: 'b 3,5 21,5 20,18 18,21.5 16,18 8,18 6,21.5 4,18|a 5,6.5 19,6.5 18.5,10 5.5,10|c 3,5 5,5 5.5,17.5 4,18',
  stew: 'a 9,20 15,20 15,22 9,22|b 5,17 19,17 20,20 4,20|c 11,3 13,3 13,17 11,17|d 11,3 13,3 13,7 11,7|b 6,9 9,9 9,15 6,15|b 15,9 18,9 18,15 15,15',
  camp: 'w 2.5,17 21.5,14 21.5,17.5 2.5,20.5|W 2.5,14 21.5,17 21.5,20.5 2.5,17.5|d 6,15 7,8 10,10 12,3 15,9 17.5,7.5 18,15|c 9.5,15 11,10 12.5,7.5 14.5,15',
  bed: 'c 2.5,9 8,6 21.5,11 16,15|b 7,7 21.5,11 16,15 5,10.5|i 2.5,9 8,6 11,7 5.5,10.2|a 2.5,9 16,15 16,18.5 2.5,12.5|a 16,15 21.5,11 21.5,14 16,18.5|w 2.5,12.5 4.5,13.5 4.5,16 2.5,15|w 14,17.7 16,18.5 16,21 14,20.2|w 20,15.2 21.5,14 21.5,17 20,18',
  sign: 'w 3,4 21,4 21,14 3,14|W 4.5,5.5 19.5,5.5 19.5,12.5 4.5,12.5|w 11,14 13,14 13,21.5 11,21.5|k 6.5,7.5 17.5,7.5 17.5,8.5 6.5,8.5|k 6.5,10 14,10 14,11 6.5,11',
  fence: 'w 5,3 8.5,3 8.5,21.5 5,21.5|w 15.5,3 19,3 19,21.5 15.5,21.5|W 2,7 22,7 22,10 2,10|W 2,14 22,14 22,17 2,17',
  anvil:
    'b 3,5 21,5 21,10 15.5,11 15.5,16 18.5,18 18.5,21 5.5,21 5.5,18 8.5,16 8.5,11 3,10|c 3,5 21,5 21,7 3,7|a 5.5,18 18.5,18 18.5,21 5.5,21',
  cake: 'i 3,9 8,6 21,8 16,12|b 3,9 16,12 16,19 3,16|a 16,12 21,8 21,15 16,19|r 7,8.2 9.5,7.8 10.5,9 8,9.5|r 14,8.8 16.5,8.5 17,9.8 14.7,10.2',
  filling: 'b 6.5,13 17.5,13 17.2,18.5 14.6,20 9.4,20 6.8,18.5|c 8,14.5 9.5,14.5 9.5,18 8,18',
  flask:
    'W 10,3 14,3 14,5.5 10,5.5|e 10,5.5 14,5.5 14,8 18.5,12.5 18,19 15,21 9,21 6,19 5.5,12.5 10,8|. 10.8,6.5 13.2,6.5 13.2,8.4 17.3,13 16.9,18.3 14.5,19.8 9.5,19.8 7.1,18.3 6.7,13 10.8,8.4',
  splash:
    'W 14,3 18,6 16.8,7.6 12.8,4.6|e 13,5 16.5,7.6 15.5,9 18.5,13.5 17.5,19 15,21 9,21 6,19 5.5,13.5 11.5,8.5|. 13.2,6.4 15.3,8 14.2,9.4 17.3,13.7 16.5,18.3 14.5,19.8 9.5,19.8 7.1,18.3 6.7,13.9 12.3,9.2',
  plant: 'b 11,21 11,4 13,2.5 13,21|c 11,16 5,11 5,8 11,12.5|c 13,13 19,8 19,5 13,9.5',
}
const FIXED: Record<string, string> = { w: '7a4d28', W: 'a87542', g: '4d9a3f', k: '26232b', i: 'efeae2', r: 'd8423a', e: 'cfe3ea' }

const BREAD: Tone = ['8f5a22', 'c98a3c', 'ecc079']
const RED: Tone = ['8f1f22', 'd33c36', 'ff9184']
const GREEN: Tone = ['2f6b2c', '55a344', 'a3dd83']
const PALE: Tone = ['a39c8f', 'ded8cc', 'ffffff']
const PINK: Tone = ['a94f58', 'e08a8c', 'fbc7bf']
const BROWN: Tone = ['5a2f1a', '8f5230', 'c08a5c']
const DARK: Tone = ['17161b', '34323b', '63606d']

const ITEMS: Record<string, [shape: string, tone: Tone]> = {
  minecart: ['cart', STONE],
  chest_minecart: ['cart', WOOD],
  coal: ['lump', DARK],
  charcoal: ['lump', ['1f1a16', '3f362f', '6e6156']],
  raw_iron: ['lump', ['8b6a55', 'c9a58d', 'efd7c5']],
  raw_gold: ['lump', GOLD],
  raw_copper: ['lump', COPPER],
  lapis_lazuli: ['lump', ['1c3a8f', '3a63cf', '8db0ff']],
  netherite_scrap: ['shard', ['4a332c', '71524a', 'a27f73']],
  quartz: ['shard', PALE],
  amethyst_shard: ['shard', ['6b3fa8', 'a66fe0', 'e0c4ff']],
  diamond: ['gem', DIAMOND],
  emerald: ['gem', ['128a45', '36cf6f', 'a8f7bd']],
  flint: ['shard', DARK],
  stick: ['stick', WOOD],
  blaze_rod: ['stick', GOLD],
  string: ['string', PALE],
  feather: ['feather', PALE],
  leather: ['leather', LEATHER],
  paper: ['paper', PALE],
  book: ['book', withAccent(BROWN, 'ded8cc')],
  writable_book: ['book', ['5a2f1a', '7a4a2c', 'ded8cc', '34323b']],
  enchanted_book: ['book', ['6b3fa8', '8c55c9', 'ded8cc', 'ffe68a']],
  experience_bottle: ['bottle', ['5a8f1f', '9fd83a', 'e6ffa0']],
  bone: ['bone', PALE],
  bone_meal: ['dust', PALE],
  gunpowder: ['dust', STONE],
  sugar: ['dust', PALE],
  redstone: ['dust', RED],
  blaze_powder: ['dust', GOLD],
  black_dye: ['dust', DARK],
  red_dye: ['dust', RED],
  blue_dye: ['dust', ['1c3a8f', '3a63cf', '8db0ff']],
  slime_ball: ['ball', GREEN],
  clay_ball: ['ball', ['6d7a8c', '9aa8ba', 'c9d3df']],
  ghast_tear: ['tear', PALE],
  ender_pearl: ['pearl', ['0f4a42', '1f7f72', '7de0cf']],
  ender_eye: ['eye', ['1f5f3a', '3f9d5f', 'b7f0a0']],
  nether_star: ['star', PALE],
  nether_wart: ['berries', RED],
  glass_bottle: ['bottle', ['b5cbd4', 'cfe3ea', 'f1fafd']],
  honey_bottle: ['bottle', ['b8690b', 'efa125', 'ffd98a']],
  bow: ['bow', WOOD],
  crossbow: ['crossbow', IRON],
  arrow: ['arrow', IRON],
  spectral_arrow: ['arrow', GOLD],
  trident: ['trident', DIAMOND],
  mace: ['mace', NETHERITE],
  shield: ['shield', IRON],
  fishing_rod: ['rod', RED],
  shears: ['shears', IRON],
  flint_and_steel: ['lighter', IRON],
  bucket: ['bucket', withAccent(IRON, '6a7078')],
  water_bucket: ['bucket', withAccent(IRON, '3f8be0')],
  lava_bucket: ['bucket', withAccent(IRON, 'f2741d')],
  milk_bucket: ['bucket', withAccent(IRON, 'ffffff')],
  compass: ['compass', withAccent(STONE, '2f3a4a')],
  clock: ['clock', GOLD],
  spyglass: ['spyglass', COPPER],
  map: ['map', ['b9a67c', 'dccba2', 'f3e8c9', '6fa8dc']],
  name_tag: ['tag', BREAD],
  lead: ['lead', BREAD],
  saddle: ['saddle', LEATHER],
  elytra: ['elytra', ['5f5a78', '8d87ab', 'c3bedb']],
  firework_rocket: ['rocket', ['b9b3a6', 'e4ded1', 'ffffff', '3f8be0']],
  totem_of_undying: ['totem', GOLD],
  apple: ['apple', RED],
  golden_apple: ['apple', GOLD],
  enchanted_golden_apple: ['apple', GOLD],
  bread: ['bread', BREAD],
  beef: ['meat', RED],
  cooked_beef: ['meat', BROWN],
  porkchop: ['meat', PINK],
  cooked_porkchop: ['meat', BREAD],
  mutton: ['meat', ['8f2f35', 'c95a58', 'f3aaa0']],
  cooked_mutton: ['meat', ['6a3a22', 'a56a40', 'd8a678']],
  chicken: ['drumstick', PINK],
  cooked_chicken: ['drumstick', BREAD],
  cod: ['fish', ['7a6a4a', 'b7a47a', 'e3d6b3']],
  cooked_cod: ['fish', BREAD],
  salmon: ['fish', ['8f3a30', 'd86a54', 'f7b39c']],
  cooked_salmon: ['fish', ['a34e22', 'e08340', 'ffc48a']],
  carrot: ['carrot', ['b4520f', 'f0862a', 'ffc07a']],
  golden_carrot: ['carrot', GOLD],
  potato: ['tuber', BREAD],
  baked_potato: ['tuber', BROWN],
  beetroot: ['beet', ['6f1f3a', 'ad3a5c', 'e58aa0']],
  wheat: ['wheat', GOLD],
  wheat_seeds: ['seeds', GREEN],
  cocoa_beans: ['seeds', BROWN],
  melon_slice: ['slice', ['b02a30', 'e2504c', 'f4f0c0']],
  pumpkin_pie: ['pie', ['a35f22', 'e0893a', 'ffc885']],
  cookie: ['cookie', BREAD],
  sugar_cane: ['cane', GREEN],
  egg: ['egg', PALE],
  sweet_berries: ['berries', RED],
  painting: ['frame', ['3f6fa8', '7fb4dc', '6aa84f']],
  item_frame: ['frame', LEATHER],
  armor_stand: ['stand', STONE],
  torch: ['torch', ['', '', 'fff2b0', 'f7a13a']],
  redstone_torch: ['torch', ['', '', 'ffc0b0', 'e0403a']],
  lantern: ['lantern', ['34383f', '555b66', 'fff2b0', 'f7a13a']],
  ladder: ['ladder', WOOD],
  oak_door: ['door', WOOD],
  oak_fence: ['fence', WOOD],
  oak_sign: ['sign', WOOD],
  rail: ['rail', withAccent(STONE, '00000000')],
  powered_rail: ['rail', withAccent(GOLD, 'd8423a')],
  hopper: ['hopper', ['3a3e46', '5a606b', '878f9c']],
  repeater: ['plate', STONE],
  comparator: ['plate', ['8a8478', 'b9b3a6', 'e4ded1']],
  lever: ['lever', STONE],
  cauldron: ['cauldron', ['3a3e46', '555b66', '7f8794']],
  brewing_stand: ['stew', ['55585f', '7f838b', 'f0c75a', 'f7a13a']],
  campfire: ['camp', ['', '', 'fff2b0', 'f7a13a']],
  red_bed: ['bed', RED],
  white_bed: ['bed', PALE],
  anvil: ['anvil', ['3a3e46', '555b66', '878f9c']],
  cake: ['cake', BREAD],
  kelp: ['plant', ['1f5f4a', '2f8a68', '6fd0a0']],
  bamboo: ['cane', ['4a8f1f', '7cc23a', 'c9f08a']],
  oak_sapling: ['sprout', GREEN],
  spruce_sapling: ['sprout', ['1f4a35', '3a7a55', '7fb893']],
}

type Face = [kind: string, ...colors: string[]]
const BLOCKS: Record<string, Face | [side: Face, top: Face]> = {
  stone: ['grain', '8d9199', '7d818a', '9ca1a9'],
  cobblestone: ['cobble', '7a7e86', '9a9fa8', '5c6068'],
  deepslate: ['layers', '4a4d57', '3d404a', '5b5f6b'],
  dirt: ['grain', '80583a', '6e4a30', '946a48'],
  grass_block: [
    ['turf', '80583a', '6e4a30', '5fa84a'],
    ['grain', '63ad4d', '549a40', '78c25f'],
  ],
  sand: ['grain', 'e2d2a0', 'd6c48e', 'eee0b5'],
  gravel: ['cobble', '8b8580', 'a39d97', '6f6a66'],
  oak_log: [
    ['bark', '6b4c2b', '573c20', '7f5d38'],
    ['rings', 'c79a5b', '8a6334', 'dcb478'],
  ],
  spruce_log: [
    ['bark', '46301c', '372514', '584025'],
    ['rings', '9a7145', '5f4226', 'b58a59'],
  ],
  birch_log: [
    ['bark', 'dcd8cf', 'c9c4b9', '3b3834'],
    ['rings', 'd9c08a', 'a88d56', 'ecd9ab'],
  ],
  oak_planks: ['boards', 'c0935a', 'a87c46', '8a6334'],
  spruce_planks: ['boards', '8a6238', '75512c', '5a3c1f'],
  glass: ['pane', 'dff1f6'],
  chest: [
    ['crate', 'a8742f', '7c5320', 'd8d8d8'],
    ['crate', 'b98238', '7c5320', ''],
  ],
  ender_chest: [
    ['crate', '274049', '14242b', '7de0cf'],
    ['crate', '31505a', '14242b', ''],
  ],
  barrel: [
    ['bark', '8a6238', '6b4a28', 'a87c46'],
    ['rings', 'a87c46', '6b4a28', 'c0935a'],
  ],
  furnace: [
    ['mouth', '7a7e86', '5c6068', '26232b'],
    ['frame', '8d9199', '6a6e76'],
  ],
  blast_furnace: [
    ['mouth', '6a7078', '4a4f57', 'f7a13a'],
    ['frame', '9aa0a9', '4a4f57'],
  ],
  smoker: [
    ['mouth', '6f5a48', '4a3a2e', 'f7a13a'],
    ['frame', '8a725c', '4a3a2e'],
  ],
  enchanting_table: [
    ['frame', '2a2338', '4bd0d2'],
    ['frame', 'a0323a', '4bd0d2'],
  ],
  bookshelf: [
    ['shelf', '8a6334', 'a0323a', '3a63cf', '4d9a3f', 'd9b04a'],
    ['boards', 'c0935a', 'a87c46', '8a6334'],
  ],
  iron_block: ['frame', 'dfe4ea', 'b3bac4'],
  gold_block: ['frame', 'f3c53b', 'c98d1b'],
  diamond_block: ['frame', '7be5e2', '35b0b5'],
  emerald_block: ['frame', '46d67c', '1d9a50'],
  netherite_block: ['frame', '4b454f', '2f2b33'],
  redstone_block: ['frame', 'd33c36', '8f1f22'],
  lapis_block: ['frame', '3a63cf', '223f94'],
  coal_block: ['frame', '34323b', '1c1b21'],
  copper_block: ['frame', 'cf7348', '9c5130'],
  obsidian: ['cobble', '2b2140', '3f3160', '171126'],
  crying_obsidian: ['ore', '2b2140', '3f3160', 'a66fe0'],
  end_stone: ['cobble', 'dcdca4', 'ebebc0', 'bdbd84'],
  netherrack: ['grain', '7a3232', '682727', '914343'],
  glowstone: ['cobble', 'f0b856', 'ffe39a', 'b47c2e'],
  sea_lantern: ['frame', 'dff3ee', '9fc9c4'],
  shulker_box: ['frame', '9a6fa0', '744c7a'],
  beacon: ['pane', 'b4f7f2'],
  conduit: ['frame', 'b59a6a', '7a6440'],
  lodestone: ['frame', '9aa0a9', '63676f'],
  respawn_anchor: ['ore', '2b2140', '3f3160', 'f0c75a'],
  scaffolding: ['boards', 'd9c08a', 'c0a468', '9a8048'],
  piston: [
    ['bark', '8d9199', '7d818a', 'a87c46'],
    ['boards', 'c0935a', 'a87c46', '8a6334'],
  ],
  sticky_piston: [
    ['bark', '8d9199', '7d818a', 'a87c46'],
    ['frame', '6fc25f', 'a87c46'],
  ],
  observer: ['mouth', '7a7e86', '5c6068', 'd33c36'],
  dispenser: ['mouth', '8d9199', '6a6e76', '26232b'],
  dropper: ['mouth', '9a9fa8', '6a6e76', '34323b'],
  tnt: [
    ['label', 'd8423a', 'f3efe6', '26232b'],
    ['rings', 'd8423a', 'f3efe6', '34323b'],
  ],
  slime_block: ['frame', '7fd06a', '4d9a3f'],
  honey_block: ['frame', 'f2b13a', 'c97f16'],
  ancient_debris: [
    ['layers', '6a4a40', '573a32', '8a665a'],
    ['rings', '7a584c', '4a332c', '9a7466'],
  ],
  diamond_ore: ['ore', '8d9199', '7d818a', '4bd0d2'],
  deepslate_diamond_ore: ['ore', '4a4d57', '3d404a', '4bd0d2'],
  iron_ore: ['ore', '8d9199', '7d818a', 'dba987'],
  gold_ore: ['ore', '8d9199', '7d818a', 'f3c53b'],
  emerald_ore: ['ore', '8d9199', '7d818a', '36cf6f'],
  pumpkin: [
    ['bark', 'e08a2b', 'c97320', 'f0a44a'],
    ['rings', 'e08a2b', '8a6334', 'f0a44a'],
  ],
  cactus: [
    ['bark', '3f8a45', '2f6e36', '8fd08a'],
    ['rings', '4f9d52', '2f6e36', '8fc97f'],
  ],
  white_wool: ['weave', 'eef0f2', 'dfe2e6'],
  red_wool: ['weave', 'b5332f', 'a02a27'],
  blue_wool: ['weave', '3c55b5', '324a9f'],
}

const paint = (color: string): number[] => {
  const value = Number.parseInt(color.slice(0, 6), 16)
  return [value >> 16, (value >> 8) & 255, value & 255, color.length === 8 ? Number.parseInt(color.slice(6), 16) : 255]
}

function drawShape(shape: string, tone: Tone): Buffer {
  const wide = SIDE * FINE
  const dots = new Uint8Array(wide * wide * 4)
  const scale = WIDE / wide
  for (const part of SHAPES[shape]!.split('|')) {
    const round = /^o([\d.,-]+) (.)$/.exec(part)
    const key = round ? round[2]! : part[0]!
    const color = key === '.' ? [0, 0, 0, 0] : paint(({ a: tone[0], b: tone[1], c: tone[2], d: tone[3] }[key] ?? FIXED[key]) || '00000000')
    const points = round
      ? null
      : part
          .slice(2)
          .split(' ')
          .map((point) => point.split(',').map(Number) as [number, number])
    const oval = round?.[1]!.split(',').map(Number)
    const inside = (x: number, y: number) => {
      if (oval) return ((x - oval[0]!) / oval[2]!) ** 2 + ((y - oval[1]!) / oval[3]!) ** 2 <= 1
      let odd = false
      for (let index = 0, before = points!.length - 1; index < points!.length; before = index++) {
        const [[ax, ay], [bx, by]] = [points![index]!, points![before]!]
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd
      }
      return odd
    }
    const xs = oval ? [oval[0]! - oval[2]!, oval[0]! + oval[2]!] : points!.map(([x]) => x)
    const ys = oval ? [oval[1]! - oval[3]!, oval[1]! + oval[3]!] : points!.map(([, y]) => y)
    const [left, right] = [Math.floor(Math.min(...xs) / scale), Math.ceil(Math.max(...xs) / scale)]
    const [top, bottom] = [Math.floor(Math.min(...ys) / scale), Math.ceil(Math.max(...ys) / scale)]
    for (let row = Math.max(0, top); row < Math.min(wide, bottom); row++)
      for (let column = Math.max(0, left); column < Math.min(wide, right); column++)
        if (inside((column + 0.5) * scale, (row + 0.5) * scale)) dots.set(color, (row * wide + column) * 4)
  }
  const pixels = new Uint8Array(SIDE * SIDE * 4)
  for (let row = 0; row < SIDE; row++)
    for (let column = 0; column < SIDE; column++) {
      const sum = [0, 0, 0, 0]
      for (let y = 0; y < FINE; y++)
        for (let x = 0; x < FINE; x++) {
          const at = ((row * FINE + y) * wide + column * FINE + x) * 4
          for (let part = 0; part < 3; part++) sum[part]! += dots[at + part]! * dots[at + 3]!
          sum[3]! += dots[at + 3]!
        }
      if (sum[3] === 0) continue
      pixels.set([sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!, sum[3]! / (FINE * FINE)], (row * SIDE + column) * 4)
    }
  return encodePng(pixels, SIDE)
}

const TILE = 32

function drawFace(seed: string, [kind, ...colors]: Face): Buffer {
  const sum = createHash('sha512').update(`${seed} ${kind}`).digest()
  const luck = (x: number, y: number) => sum[(x * 7 + y * 13 + ((x * y) % 11)) % sum.length]! / 255
  const pixels = new Uint8Array(TILE * TILE * 4)
  const [main = 'ffffff', second = main, third = main] = colors
  const pick = (x: number, y: number): string => {
    const [cx, cy] = [x >> 2, y >> 2]
    const edge = x < 2 || y < 2 || x >= TILE - 2 || y >= TILE - 2
    const away = Math.max(Math.abs(x - 15.5), Math.abs(y - 15.5))
    if (kind === 'grain') return luck(cx, cy) > 0.72 ? third : luck(cx + 3, cy + 5) > 0.66 ? second : main
    if (kind === 'weave') return ((x >> 1) + (y >> 1)) % 2 ? main : second
    if (kind === 'layers') return luck(cx >> 1, y >> 2) > 0.68 ? third : luck(3, y >> 2) > 0.5 ? second : main
    if (kind === 'cobble') {
      const row = y >> 3
      const shifted = (x + (row % 2) * 6) % TILE
      if (y % 8 === 7 || shifted % 11 === 10) return third
      return luck((shifted / 11) | 0, row) > 0.5 ? second : main
    }
    if (kind === 'turf') return y < 7 + luck(cx, 1) * 5 ? third : luck(cx, cy) > 0.6 ? second : main
    if (kind === 'bark') return luck(x >> 2, y >> 4) > 0.78 ? third : (x >> 2) % 2 ? second : main
    if (kind === 'rings') return away > 13 ? second : Math.floor(away / 3) % 2 ? main : third
    if (kind === 'boards') return y % 8 === 7 || (x + (y >> 3) * 13) % TILE === 0 ? third : luck(cx, cy) > 0.7 ? second : main
    if (kind === 'pane') return edge || (x + y > 16 && x + y < 20 && x < 13 && y < 13) ? main : '00000000'
    if (kind === 'frame') return edge ? second : x < 5 || y < 5 ? main : luck(cx, cy) > 0.8 ? second : main
    if (kind === 'crate') {
      if (third && x > 13 && x < 18 && y > 10 && y < 17) return third
      return edge || y === 12 || y === 13 ? second : luck(cx, cy) > 0.75 ? second : main
    }
    if (kind === 'mouth') return x > 8 && x < 23 && y > 15 && y < 25 ? third : edge ? second : luck(cx, cy) > 0.7 ? second : main
    if (kind === 'label') {
      if (y < 11 || y > 20) return (x >> 2) % 2 ? main : 'b8352f'
      return y > 13 && y < 18 && ((x > 4 && x < 9) || (x > 13 && x < 18) || (x > 22 && x < 27)) ? third : second
    }
    if (kind === 'shelf') {
      if (y % 16 < 3) return main
      return x % 5 === 4 ? '3f2b16' : colors[1 + ((((x / 5) | 0) * 3 + (y >> 4)) % 4)]!
    }
    const spots = [
      [8, 9],
      [21, 7],
      [15, 17],
      [25, 21],
      [7, 24],
    ]
    if (spots.some(([a, b]) => Math.abs(x - a!) + Math.abs(y - b!) < 4)) return third
    return luck(cx, cy) > 0.65 ? second : main
  }
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) pixels.set(paint(pick(x, y)), (y * TILE + x) * 4)
  return encodePng(pixels, TILE)
}

const CUBE = {
  display: { gui: { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] } },
  elements: [
    {
      from: [0, 0, 0],
      to: [16, 16, 16],
      faces: Object.fromEntries(
        ['down', 'up', 'north', 'south', 'west', 'east'].map((side) => [
          side,
          { texture: side === 'up' || side === 'down' ? '#top' : '#side' },
        ]),
      ),
    },
  ],
}

const GEAR = /^(wooden|stone|iron|golden|diamond|netherite|leather|turtle)_(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots)$/
const METAL = /^(iron|gold|copper|netherite)_(ingot|nugget)$/

function shapeOf(id: string): [shape: string, tone: Tone] | null {
  const [, material, kind] = GEAR.exec(id) ?? []
  if (material && kind) return [kind, MATERIAL[material]!]
  const [, metal, form] = METAL.exec(id) ?? []
  if (metal && form) return [form, { iron: IRON, gold: GOLD, copper: COPPER, netherite: NETHERITE }[metal]!]
  if (id === 'brick') return ['ingot', ['8a3f2c', 'b85c43', 'e0917a']]
  return ITEMS[id] ?? null
}

function* clientFiles(ids: string[]): Generator<Packing> {
  const json = (name: string, content: unknown): Packing => ({
    name: `assets/minecraft/${name}.json`,
    from: Buffer.from(JSON.stringify(content)),
  })
  const image = (name: string, body: Buffer): Packing => ({ name: `assets/minecraft/textures/${name}.png`, from: body })
  yield json('models/block/cube', CUBE)
  yield json('models/item/generated', { parent: 'builtin/generated', gui_light: 'front' })
  for (const id of ids) {
    const brew = /^(?:splash_)?potion$/.test(id)
    const model = (path: string, tints: unknown[] = []) =>
      json(`items/${id}`, { model: { type: 'minecraft:model', model: `minecraft:${path}`, ...(tints.length > 0 ? { tints } : {}) } })
    const block = BLOCKS[id]
    if (block) {
      const [side, top] = (Array.isArray(block[0]) ? block : [block, block]) as [Face, Face]
      yield image(`block/${id}`, drawFace(id, side))
      yield image(`block/${id}_top`, drawFace(`${id} oben`, top))
      yield json(`models/block/${id}`, {
        parent: 'minecraft:block/cube',
        textures: { side: `minecraft:block/${id}`, top: `minecraft:block/${id}_top` },
      })
      yield model(`block/${id}`)
      continue
    }
    if (brew) {
      yield image('item/bottle_filling', drawShape('filling', ['', 'd8d8d8', 'ffffff']))
      yield image(`item/${id}`, drawShape(id === 'potion' ? 'flask' : 'splash', PALE))
      yield json(`models/item/${id}`, {
        parent: 'minecraft:item/generated',
        textures: { layer0: 'minecraft:item/bottle_filling', layer1: `minecraft:item/${id}` },
      })
      yield model(`item/${id}`, [{ type: 'minecraft:potion', default: 0x385dc6 }])
      continue
    }
    const shape = shapeOf(id)
    if (!shape) continue
    yield image(`item/${id}`, drawShape(...shape))
    yield json(`models/item/${id}`, { parent: 'minecraft:item/generated', textures: { layer0: `minecraft:item/${id}` } })
    yield model(`item/${id}`)
  }
}

let client: Promise<Buffer> | null = null

export function clientJar(): Promise<Buffer> {
  client ??= (async () => {
    const mark = createHash('sha256').update(await readFile(new URL(import.meta.url)))
    const folder = join(tmpdir(), 'headland-demo')
    const file = join(folder, `${mark.update(REGISTRIES.item.join()).digest('hex').slice(0, 16)}.jar`)
    if (existsSync(file)) return readFile(file)
    const parts: Buffer[] = []
    for await (const part of zipParts(clientFiles(REGISTRIES.item as string[]))) parts.push(part)
    const jar = Buffer.concat(parts)
    await mkdir(folder, { recursive: true })
    await writeFile(`${file}.${process.pid}`, jar)
    await rename(`${file}.${process.pid}`, file)
    return jar
  })()
  return client
}

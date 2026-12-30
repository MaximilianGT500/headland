import { either } from './words.ts'

type Kind = 'block' | 'item' | 'entity' | 'biome' | 'effect' | 'enchantment'

const BLOCKS = `
stone|Stein|Stone
cobblestone|Bruchstein|Cobblestone
deepslate|Tiefenschiefer|Deepslate
dirt|Erde|Dirt
grass_block|Grasblock|Grass Block
sand|Sand|Sand
gravel|Kies|Gravel
oak_log|Eichenstamm|Oak Log
spruce_log|Fichtenstamm|Spruce Log
birch_log|Birkenstamm|Birch Log
oak_planks|Eichenholzbretter|Oak Planks
spruce_planks|Fichtenholzbretter|Spruce Planks
glass|Glas|Glass
torch|Fackel|Torch
lantern|Laterne|Lantern
ladder|Leiter|Ladder
chest|Truhe|Chest
barrel|Fass|Barrel
furnace|Ofen|Furnace
blast_furnace|Schmelzofen|Blast Furnace
smoker|Räucherofen|Smoker
anvil|Amboss|Anvil
enchanting_table|Zaubertisch|Enchanting Table
bookshelf|Bücherregal|Bookshelf
brewing_stand|Braustand|Brewing Stand
cauldron|Kessel|Cauldron
campfire|Lagerfeuer|Campfire
red_bed|Rotes Bett|Red Bed
white_bed|Weißes Bett|White Bed
oak_door|Eichenholztür|Oak Door
oak_fence|Eichenholzzaun|Oak Fence
oak_sign|Eichenholzschild|Oak Sign
iron_block|Eisenblock|Block of Iron
gold_block|Goldblock|Block of Gold
diamond_block|Diamantblock|Block of Diamond
emerald_block|Smaragdblock|Block of Emerald
netherite_block|Netheritblock|Block of Netherite
redstone_block|Redstone-Block|Block of Redstone
lapis_block|Lapislazuliblock|Block of Lapis Lazuli
coal_block|Kohleblock|Block of Coal
copper_block|Kupferblock|Block of Copper
obsidian|Obsidian|Obsidian
crying_obsidian|Weinender Obsidian|Crying Obsidian
end_stone|Endstein|End Stone
netherrack|Netherrack|Netherrack
glowstone|Leuchtstein|Glowstone
sea_lantern|Seelaterne|Sea Lantern
shulker_box|Shulker-Kiste|Shulker Box
ender_chest|Endertruhe|Ender Chest
beacon|Leuchtfeuer|Beacon
conduit|Aquisator|Conduit
lodestone|Leitstein|Lodestone
respawn_anchor|Seelenanker|Respawn Anchor
scaffolding|Gerüst|Scaffolding
rail|Schiene|Rail
powered_rail|Antriebsschiene|Powered Rail
hopper|Trichter|Hopper
redstone|Redstone-Staub|Redstone Dust
redstone_torch|Redstone-Fackel|Redstone Torch
repeater|Redstone-Verstärker|Redstone Repeater
comparator|Redstone-Komparator|Redstone Comparator
piston|Kolben|Piston
sticky_piston|Klebriger Kolben|Sticky Piston
observer|Beobachter|Observer
dispenser|Werfer|Dispenser
dropper|Spender|Dropper
lever|Hebel|Lever
tnt|TNT|TNT
slime_block|Schleimblock|Slime Block
honey_block|Honigblock|Honey Block
ancient_debris|Antiker Schrott|Ancient Debris
diamond_ore|Diamanterz|Diamond Ore
deepslate_diamond_ore|Tiefenschiefer-Diamanterz|Deepslate Diamond Ore
iron_ore|Eisenerz|Iron Ore
gold_ore|Golderz|Gold Ore
emerald_ore|Smaragderz|Emerald Ore
pumpkin|Kürbis|Pumpkin
cake|Kuchen|Cake
kelp|Seetang|Kelp
cactus|Kaktus|Cactus
bamboo|Bambus|Bamboo
oak_sapling|Eichensetzling|Oak Sapling
spruce_sapling|Fichtensetzling|Spruce Sapling
white_wool|Weiße Wolle|White Wool
red_wool|Rote Wolle|Red Wool
blue_wool|Blaue Wolle|Blue Wool
`
const ITEMS = `
minecart|Lore|Minecart
chest_minecart|Güterlore|Minecart with Chest
coal|Kohle|Coal
charcoal|Holzkohle|Charcoal
raw_iron|Roheisen|Raw Iron
iron_ingot|Eisenbarren|Iron Ingot
iron_nugget|Eisenklumpen|Iron Nugget
raw_gold|Rohgold|Raw Gold
gold_ingot|Goldbarren|Gold Ingot
raw_copper|Rohkupfer|Raw Copper
copper_ingot|Kupferbarren|Copper Ingot
lapis_lazuli|Lapislazuli|Lapis Lazuli
diamond|Diamant|Diamond
emerald|Smaragd|Emerald
netherite_scrap|Netheritplatten|Netherite Scrap
netherite_ingot|Netheritbarren|Netherite Ingot
quartz|Netherquarz|Nether Quartz
amethyst_shard|Amethystscherbe|Amethyst Shard
flint|Feuerstein|Flint
stick|Stock|Stick
string|Faden|String
feather|Feder|Feather
leather|Leder|Leather
paper|Papier|Paper
book|Buch|Book
writable_book|Buch und Feder|Book and Quill
enchanted_book|Verzaubertes Buch|Enchanted Book
experience_bottle|Erfahrungsfläschchen|Bottle o' Enchanting
bone|Knochen|Bone
bone_meal|Knochenmehl|Bone Meal
gunpowder|Schwarzpulver|Gunpowder
slime_ball|Schleimball|Slimeball
blaze_rod|Lohenrute|Blaze Rod
blaze_powder|Lohenstaub|Blaze Powder
ghast_tear|Ghast-Träne|Ghast Tear
ender_pearl|Enderperle|Ender Pearl
ender_eye|Enderauge|Eye of Ender
nether_star|Netherstern|Nether Star
nether_wart|Netherwarze|Nether Wart
glass_bottle|Glasflasche|Glass Bottle
potion|Trank|Potion
splash_potion|Wurftrank|Splash Potion
clay_ball|Tonklumpen|Clay Ball
brick|Ziegel|Brick
wooden_sword|Holzschwert|Wooden Sword
wooden_pickaxe|Holzspitzhacke|Wooden Pickaxe
stone_sword|Steinschwert|Stone Sword
stone_pickaxe|Steinspitzhacke|Stone Pickaxe
stone_axe|Steinaxt|Stone Axe
stone_shovel|Steinschaufel|Stone Shovel
iron_sword|Eisenschwert|Iron Sword
iron_pickaxe|Eisenspitzhacke|Iron Pickaxe
iron_axe|Eisenaxt|Iron Axe
iron_shovel|Eisenschaufel|Iron Shovel
iron_hoe|Eisenhacke|Iron Hoe
diamond_sword|Diamantschwert|Diamond Sword
diamond_pickaxe|Diamantspitzhacke|Diamond Pickaxe
diamond_axe|Diamantaxt|Diamond Axe
diamond_shovel|Diamantschaufel|Diamond Shovel
diamond_hoe|Diamanthacke|Diamond Hoe
netherite_sword|Netheritschwert|Netherite Sword
netherite_pickaxe|Netheritspitzhacke|Netherite Pickaxe
netherite_axe|Netheritaxt|Netherite Axe
netherite_shovel|Netheritschaufel|Netherite Shovel
netherite_hoe|Netherithacke|Netherite Hoe
golden_shovel|Goldschaufel|Golden Shovel
bow|Bogen|Bow
crossbow|Armbrust|Crossbow
arrow|Pfeil|Arrow
spectral_arrow|Spektralpfeil|Spectral Arrow
trident|Dreizack|Trident
mace|Streitkolben|Mace
shield|Schild|Shield
fishing_rod|Angel|Fishing Rod
shears|Schere|Shears
flint_and_steel|Feuerzeug|Flint and Steel
bucket|Eimer|Bucket
water_bucket|Wassereimer|Water Bucket
lava_bucket|Lavaeimer|Lava Bucket
compass|Kompass|Compass
clock|Uhr|Clock
spyglass|Fernrohr|Spyglass
map|Leere Karte|Empty Map
name_tag|Namensschild|Name Tag
lead|Leine|Lead
saddle|Sattel|Saddle
elytra|Elytren|Elytra
firework_rocket|Feuerwerksrakete|Firework Rocket
totem_of_undying|Totem der Unsterblichkeit|Totem of Undying
leather_helmet|Lederkappe|Leather Cap
leather_chestplate|Lederjacke|Leather Tunic
leather_leggings|Lederhose|Leather Pants
leather_boots|Lederstiefel|Leather Boots
golden_helmet|Goldhelm|Golden Helmet
iron_helmet|Eisenhelm|Iron Helmet
iron_chestplate|Eisenharnisch|Iron Chestplate
iron_leggings|Eisenbeinschutz|Iron Leggings
iron_boots|Eisenstiefel|Iron Boots
diamond_helmet|Diamanthelm|Diamond Helmet
diamond_chestplate|Diamantharnisch|Diamond Chestplate
diamond_leggings|Diamantbeinschutz|Diamond Leggings
diamond_boots|Diamantstiefel|Diamond Boots
netherite_helmet|Netherithelm|Netherite Helmet
netherite_chestplate|Netheritharnisch|Netherite Chestplate
netherite_leggings|Netheritbeinschutz|Netherite Leggings
netherite_boots|Netheritstiefel|Netherite Boots
turtle_helmet|Schildkrötenpanzer|Turtle Shell
apple|Apfel|Apple
golden_apple|Goldener Apfel|Golden Apple
enchanted_golden_apple|Verzauberter goldener Apfel|Enchanted Golden Apple
bread|Brot|Bread
beef|Rohes Rindfleisch|Raw Beef
cooked_beef|Steak|Steak
porkchop|Rohes Schweinefleisch|Raw Porkchop
cooked_porkchop|Gebratenes Schweinefleisch|Cooked Porkchop
chicken|Rohes Hühnchen|Raw Chicken
cooked_chicken|Gebratenes Hühnchen|Cooked Chicken
mutton|Rohes Hammelfleisch|Raw Mutton
cooked_mutton|Gebratenes Hammelfleisch|Cooked Mutton
cod|Roher Kabeljau|Raw Cod
cooked_cod|Gebratener Kabeljau|Cooked Cod
salmon|Roher Lachs|Raw Salmon
cooked_salmon|Gebratener Lachs|Cooked Salmon
carrot|Karotte|Carrot
golden_carrot|Goldene Karotte|Golden Carrot
potato|Kartoffel|Potato
baked_potato|Ofenkartoffel|Baked Potato
beetroot|Rote Bete|Beetroot
wheat|Weizen|Wheat
wheat_seeds|Weizenkörner|Wheat Seeds
melon_slice|Melonenscheibe|Melon Slice
pumpkin_pie|Kürbiskuchen|Pumpkin Pie
cookie|Keks|Cookie
honey_bottle|Honigflasche|Honey Bottle
sugar|Zucker|Sugar
sugar_cane|Zuckerrohr|Sugar Cane
egg|Ei|Egg
milk_bucket|Milcheimer|Milk Bucket
cocoa_beans|Kakaobohnen|Cocoa Beans
sweet_berries|Süßbeeren|Sweet Berries
black_dye|Schwarzer Farbstoff|Black Dye
red_dye|Roter Farbstoff|Red Dye
blue_dye|Blauer Farbstoff|Blue Dye
painting|Gemälde|Painting
item_frame|Rahmen|Item Frame
armor_stand|Rüstungsständer|Armor Stand
`
const ENTITIES = `
creeper|Creeper|Creeper
zombie|Zombie|Zombie
skeleton|Skelett|Skeleton
spider|Spinne|Spider
cave_spider|Höhlenspinne|Cave Spider
enderman|Enderman|Enderman
witch|Hexe|Witch
slime|Schleim|Slime
zombified_piglin|Zombifizierter Piglin|Zombified Piglin
piglin|Piglin|Piglin
ghast|Ghast|Ghast
blaze|Lohe|Blaze
wither|Wither|Wither
ender_dragon|Enderdrache|Ender Dragon
guardian|Wächter|Guardian
phantom|Phantom|Phantom
drowned|Ertrunkener|Drowned
husk|Wüstenzombie|Husk
stray|Eiswanderer|Stray
pillager|Plünderer|Pillager
villager|Dorfbewohner|Villager
iron_golem|Eisengolem|Iron Golem
cow|Kuh|Cow
pig|Schwein|Pig
sheep|Schaf|Sheep
chicken|Huhn|Chicken
horse|Pferd|Horse
wolf|Wolf|Wolf
cat|Katze|Cat
fox|Fuchs|Fox
bee|Biene|Bee
player|Spieler|Player
item|Gegenstand|Item
`
const BIOMES = `
badlands|Tafelberge|Badlands
bamboo_jungle|Bambusdschungel|Bamboo Jungle
basalt_deltas|Basaltdeltas|Basalt Deltas
beach|Strand|Beach
birch_forest|Birkenwald|Birch Forest
cherry_grove|Kirschberghain|Cherry Grove
cold_ocean|Kalter Ozean|Cold Ocean
crimson_forest|Karmesinwald|Crimson Forest
dappled_forest|Rotlaubwald|Dappled Forest
dark_forest|Dunkler Wald|Dark Forest
deep_cold_ocean|Kalte Tiefsee|Deep Cold Ocean
deep_dark|Tiefes Dunkel|Deep Dark
deep_frozen_ocean|Vereiste Tiefsee|Deep Frozen Ocean
deep_lukewarm_ocean|Lauwarme Tiefsee|Deep Lukewarm Ocean
deep_ocean|Tiefsee|Deep Ocean
desert|Wüste|Desert
dripstone_caves|Tropfsteinhöhlen|Dripstone Caves
end_barrens|End-Kargland|End Barrens
end_highlands|End-Hochland|End Highlands
end_midlands|End-Mittelland|End Midlands
eroded_badlands|Abgetragene Tafelberge|Eroded Badlands
flower_forest|Blumenwald|Flower Forest
forest|Wald|Forest
frozen_ocean|Vereister Ozean|Frozen Ocean
frozen_peaks|Vereiste Gipfel|Frozen Peaks
frozen_river|Vereister Fluss|Frozen River
grove|Berghain|Grove
ice_caves|Eishöhlen|Ice Caves
ice_spikes|Eiszapfentundra|Ice Spikes
jagged_peaks|Zerklüftete Gipfel|Jagged Peaks
jungle|Dschungel|Jungle
lukewarm_ocean|Lauwarmer Ozean|Lukewarm Ocean
lush_caves|Üppige Höhlen|Lush Caves
mangrove_swamp|Mangrovensumpf|Mangrove Swamp
meadow|Alm|Meadow
mushroom_fields|Pilzland|Mushroom Fields
nether_wastes|Nether-Ödland|Nether Wastes
ocean|Ozean|Ocean
old_growth_birch_forest|Birken-Urwald|Old Growth Birch Forest
old_growth_pine_taiga|Kiefern-Urtaiga|Old Growth Pine Taiga
old_growth_spruce_taiga|Fichten-Urtaiga|Old Growth Spruce Taiga
pale_garden|Blasser Garten|Pale Garden
plains|Ebene|Plains
river|Fluss|River
savanna|Savanne|Savanna
savanna_plateau|Savannenhochebene|Savanna Plateau
small_end_islands|Kleine Endinseln|Small End Islands
snowy_beach|Verschneiter Strand|Snowy Beach
snowy_plains|Verschneite Ebene|Snowy Plains
snowy_slopes|Verschneite Hänge|Snowy Slopes
snowy_taiga|Verschneite Taiga|Snowy Taiga
soul_sand_valley|Seelensandtal|Soul Sand Valley
sparse_jungle|Lichter Dschungel|Sparse Jungle
stony_peaks|Steinige Gipfel|Stony Peaks
stony_shore|Steinige Küste|Stony Shore
sulfur_caves|Schwefelhöhlen|Sulfur Caves
sunflower_plains|Sonnenblumenebene|Sunflower Plains
swamp|Sumpf|Swamp
taiga|Taiga|Taiga
the_end|Das Ende|The End
the_void|Die Leere|The Void
warm_ocean|Warmer Ozean|Warm Ocean
warped_forest|Wirrwald|Warped Forest
windswept_forest|Zerzauster Wald|Windswept Forest
windswept_gravelly_hills|Zerzauste Geröllhügel|Windswept Gravelly Hills
windswept_hills|Zerzauste Hügel|Windswept Hills
windswept_savanna|Zerzauste Savanne|Windswept Savanna
wooded_badlands|Bewaldete Tafelberge|Wooded Badlands
`
const EFFECTS = `
absorption|Absorption|Absorption
bad_omen|Drohendes Unheil|Bad Omen
blindness|Blindheit|Blindness
breath_of_the_nautilus|Atem des Nautilus|Breath of the Nautilus
conduit_power|Meereskraft|Conduit Power
darkness|Dunkelheit|Darkness
dolphins_grace|Gunst des Delfins|Dolphin's Grace
fire_resistance|Feuerresistenz|Fire Resistance
freezing|Frost|Freezing
glowing|Leuchten|Glowing
haste|Eile|Haste
health_boost|Extraenergie|Health Boost
hero_of_the_village|Held des Dorfes|Hero of the Village
hunger|Hunger|Hunger
infested|Befallen|Infested
instant_damage|Direktschaden|Instant Damage
instant_health|Direktheilung|Instant Health
invisibility|Unsichtbarkeit|Invisibility
jump_boost|Sprungkraft|Jump Boost
levitation|Schwebekraft|Levitation
luck|Glück|Luck
mining_fatigue|Abbaulähmung|Mining Fatigue
nausea|Übelkeit|Nausea
night_vision|Nachtsicht|Night Vision
oozing|Schleimen|Oozing
poison|Vergiftung|Poison
raid_omen|Drohender Überfall|Raid Omen
regeneration|Regeneration|Regeneration
resistance|Resistenz|Resistance
saturation|Sättigung|Saturation
slow_falling|Sanfter Fall|Slow Falling
slowness|Langsamkeit|Slowness
speed|Schnelligkeit|Speed
strength|Stärke|Strength
trial_omen|Drohende Prüfung|Trial Omen
unluck|Pech|Bad Luck
water_breathing|Unterwasseratmung|Water Breathing
weakness|Schwäche|Weakness
weaving|Weben|Weaving
wind_charged|Windgeladen|Wind Charged
wither|Verdorrung|Wither
`
const ENCHANTMENTS = `
sharpness|Schärfe|Sharpness
efficiency|Effizienz|Efficiency
unbreaking|Haltbarkeit|Unbreaking
fortune|Glück|Fortune
silk_touch|Behutsamkeit|Silk Touch
fire_protection|Feuerschutz|Fire Protection
protection|Schutz|Protection
mending|Reparatur|Mending
looting|Plünderung|Looting
power|Stärke|Power
infinity|Unendlichkeit|Infinity
feather_falling|Federfall|Feather Falling
`
const ADVANCEMENTS = `
story/root|Minecraft|Der Anfang einer langen Geschichte|Minecraft|The start of a long story
story/mine_stone|Steinzeit|Bau mit der ersten Spitzhacke Stein ab|Stone Age|Dig up stone with your first pickaxe
story/upgrade_tools|Technischer Fortschritt|Stell eine bessere Spitzhacke her|Getting an Upgrade|Make a better pickaxe
story/smelt_iron|Metallurgie|Schmilz dein erstes Eisen|Acquire Hardware|Smelt your first iron
story/obtain_armor|Mach dich fein|Schütz dich mit Rüstung aus Eisen|Suit Up|Protect yourself with iron armor
story/lava_bucket|Manche mögen’s heiß|Füll einen Eimer mit Lava|Hot Stuff|Fill a bucket with lava
story/iron_tools|Zu viel Eisen im Blut|Bau dir eine Spitzhacke aus Eisen|Isn't It Iron Pick?|Make an iron pickaxe
story/form_obsidian|Ice Bucket Challenge|Hol dir einen Block Obsidian|Ice Bucket Challenge|Get a block of obsidian
story/mine_diamond|Diamanten!|Finde Diamanten|Diamonds!|Find diamonds
story/enter_the_nether|Wir müssen noch tiefer|Bau ein Portal und geh hindurch|We Need to Go Deeper|Build a portal and step through
story/enchant_item|Verzauberer|Verzauber einen Gegenstand|Enchanter|Enchant an item
story/follow_ender_eye|Das fliegende Auge|Lass dich zur Festung führen|Eye Spy|Let it lead you to the stronghold
story/enter_the_end|Das Ende?|Betritt das Ende|The End?|Set foot in the End
nether/root|Nether|Nimm leichte Kleidung mit|Nether|Pack light clothes
nether/find_fortress|Eine schreckliche Festung|Finde eine Netherfestung|A Terrible Fortress|Find a nether fortress
nether/obtain_blaze_rod|Spiel mit dem Feuer|Nimm einer Lohe ihre Rute ab|Into Fire|Take a rod from a blaze
nether/brew_potion|Alchemie|Brau einen Trank|Local Brewery|Brew a potion
nether/obtain_ancient_debris|Verborgen in den Tiefen|Grab antiken Schrott aus|Hidden in the Depths|Dig up ancient debris
nether/ride_strider|Mach diesem „Boot“ Beine|Reite einen Schreiter mit einer Rute|This Boat Has Legs|Ride a strider with a stick
nether/create_beacon|Den Nachbarn heimleuchten|Bau ein Leuchtfeuer und schalte es ein|Bring Home the Beacon|Build a beacon and light it
end/root|Das Ende|Oder doch erst der Anfang?|The End|Or only the beginning?
end/kill_dragon|Befreie das Ende|Besieg den Drachen|Free the End|Beat the dragon
end/elytra|Hinterm Horizont geht’s weiter|Finde Elytren|Sky's the Limit|Find elytra
adventure/root|Abenteuer|Zieh los, erkunde und kämpfe|Adventure|Head out, explore and fight
adventure/kill_a_mob|Monsterjäger|Besieg ein Monster|Monster Hunter|Beat a monster
adventure/sleep_in_bed|Träum was Schönes|Schlaf, um deinen Startpunkt zu ändern|Sweet Dreams|Sleep to move your spawn point
adventure/trade|Was für ein Geschäft!|Handle mit einem Dorfbewohner|What a Deal!|Trade with a villager
adventure/shoot_arrow|Zielübungen|Triff etwas mit einem Pfeil|Take Aim|Hit something with an arrow
adventure/summon_iron_golem|Das 1. Gesetz der Robotik|Bau einen Eisengolem für ein Dorf|Hired Help|Build an iron golem for a village
adventure/adventuring_time|Abenteuerzeit|Besuch jedes Biom der Oberwelt|Adventuring Time|Visit every biome of the overworld
husbandry/root|Landwirtschaft|Die Welt ist voller Freunde und Essen|Husbandry|The world is full of friends and food
husbandry/plant_seed|Hobbygärtner|Säe etwas aus und sieh zu, wie es wächst|A Seedy Place|Sow something and watch it grow
husbandry/breed_an_animal|Die Hühnchen und die Blümchen|Vermehre zwei Tiere|The Parrots and the Bats|Breed two animals
husbandry/tame_an_animal|Allerbeste Freunde|Zähme ein Tier|Best Friends Forever|Tame an animal
husbandry/fishy_business|Anglerglück|Fang einen Fisch|Fishy Business|Catch a fish
husbandry/balanced_diet|Ausgewogene Ernährung|Iss alles, was sich essen lässt|A Balanced Diet|Eat everything there is to eat
`

const LISTS: Record<Kind, string> = {
  block: BLOCKS,
  item: ITEMS,
  entity: ENTITIES,
  biome: BIOMES,
  effect: EFFECTS,
  enchantment: ENCHANTMENTS,
}
const rowsOf = (text: string) =>
  text
    .trim()
    .split('\n')
    .map((line) => line.split('|'))

export const REGISTRIES = {
  item: rowsOf(`${BLOCKS.trim()}\n${ITEMS.trim()}`).map(([id]) => id),
  block: rowsOf(BLOCKS).map(([id]) => id),
  entity_type: rowsOf(ENTITIES).map(([id]) => id),
  'worldgen/biome': rowsOf(BIOMES).map(([id]) => id),
  mob_effect: rowsOf(EFFECTS).map(([id]) => id),
  enchantment: rowsOf(ENCHANTMENTS).map(([id]) => id),
  advancement: rowsOf(ADVANCEMENTS).map(([id]) => id),
}

const WEAR: Record<string, number> = { wooden: 59, stone: 131, iron: 250, golden: 32, diamond: 1561, netherite: 2031 }
const SOLE: Record<string, number> = {
  bow: 384,
  crossbow: 465,
  elytra: 432,
  fishing_rod: 64,
  flint_and_steel: 64,
  shears: 238,
  shield: 336,
  trident: 250,
  diamond_helmet: 363,
  diamond_chestplate: 528,
  diamond_leggings: 495,
  diamond_boots: 429,
  iron_helmet: 165,
  iron_chestplate: 240,
  iron_leggings: 225,
  iron_boots: 195,
}
export const TRAITS = Object.fromEntries(
  REGISTRIES.item.map((id) => {
    const tool = /^([a-z]+)_(?:sword|pickaxe|axe|shovel|hoe)$/.exec(id!)?.[1]
    const most = SOLE[id!] ?? (tool ? WEAR[tool] : undefined)
    return [id, { 'minecraft:max_stack_size': most ? 1 : 64, ...(most ? { 'minecraft:max_damage': most, 'minecraft:damage': 0 } : {}) }]
  }),
)

const ICONS: Record<string, string> = {
  'story/root': 'grass_block',
  'story/mine_stone': 'wooden_pickaxe',
  'story/upgrade_tools': 'stone_pickaxe',
  'story/smelt_iron': 'iron_ingot',
  'story/obtain_armor': 'iron_chestplate',
  'story/lava_bucket': 'lava_bucket',
  'story/iron_tools': 'iron_pickaxe',
  'story/form_obsidian': 'obsidian',
  'story/mine_diamond': 'diamond',
  'story/enter_the_nether': 'flint_and_steel',
  'story/enchant_item': 'enchanted_book',
  'story/follow_ender_eye': 'ender_eye',
  'story/enter_the_end': 'end_stone',
  'nether/root': 'netherrack',
  'nether/find_fortress': 'nether_wart',
  'nether/obtain_blaze_rod': 'blaze_rod',
  'nether/brew_potion': 'potion',
  'nether/obtain_ancient_debris': 'ancient_debris',
  'nether/ride_strider': 'stick',
  'nether/create_beacon': 'beacon',
  'end/root': 'end_stone',
  'end/kill_dragon': 'nether_star',
  'end/elytra': 'elytra',
  'adventure/root': 'map',
  'adventure/kill_a_mob': 'iron_sword',
  'adventure/sleep_in_bed': 'red_bed',
  'adventure/trade': 'emerald',
  'adventure/shoot_arrow': 'bow',
  'adventure/summon_iron_golem': 'pumpkin',
  'adventure/adventuring_time': 'diamond_boots',
  'husbandry/root': 'wheat',
  'husbandry/plant_seed': 'wheat_seeds',
  'husbandry/breed_an_animal': 'carrot',
  'husbandry/tame_an_animal': 'lead',
  'husbandry/fishy_business': 'fishing_rod',
  'husbandry/balanced_diet': 'apple',
}
export const GOALS = Object.fromEntries(Object.entries(ICONS).map(([id, item]) => [id, { display: { icon: { id: `minecraft:${item}` } } }]))

const BREWS = [
  ['healing', 'der Heilung', 'Healing'],
  ['swiftness', 'der Schnelligkeit', 'Swiftness'],
  ['night_vision', 'der Nachtsicht', 'Night Vision'],
  ['fire_resistance', 'der Feuerresistenz', 'Fire Resistance'],
  ['water_breathing', 'der Unterwasseratmung', 'Water Breathing'],
]

export function linesOf(german: boolean): Record<string, string> {
  const lines: Record<string, string> = {}
  for (const [id, de, en] of BREWS)
    for (const [kind, before, name] of [
      ['potion', 'Trank', 'Potion'],
      ['splash_potion', 'Wurftrank', 'Splash Potion'],
    ])
      lines[`item.minecraft.${kind}.effect.${id}`] = german ? `${before} ${de}` : `${name} of ${en}`
  for (const [kind, text] of Object.entries(LISTS))
    for (const [id, de, en] of rowsOf(text)) lines[`${kind}.minecraft.${id}`] = (german ? de : en)!
  for (const [id, title, text, name, story] of rowsOf(ADVANCEMENTS)) {
    const key = `advancements.${id!.replaceAll('/', '.')}`
    lines[`${key}.title`] = (german ? title : name)!
    lines[`${key}.description`] = (german ? text : story)!
  }
  return lines
}

export const titleOf = (id: string) => {
  const row = rowsOf(ADVANCEMENTS).find(([known]) => known === id)!
  return either(row[1]!, row[3]!)
}

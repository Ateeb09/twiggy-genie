// Seeds restaurants and dishes from data/*.json. Safe to re-run (upserts by id).
// Usage: npm run db:push && npm run db:seed
import "dotenv/config";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { db, schema } from "../src/db";

type RawRestaurant = {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
};
type RawDish = {
  id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean; spice_level: number; allergens: string[]; price: number;
  prep_minutes: number; rating: number;
};

const load = <T>(f: string): T => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8"));

async function main() {
  const restaurants = load<RawRestaurant[]>("restaurants.json");
  const dishes = load<RawDish[]>("dishes.json");

  await db.insert(schema.restaurants).values(restaurants.map((r) => ({
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine,
    description: r.description, // stored raw; sanitized on the way out (lib/sanitize.ts)
    lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours,
    isOpen: r.is_open, priceBand: r.price_band,
  }))).onConflictDoUpdate({
    target: schema.restaurants.id,
    set: {
      name: sql`excluded.name`, city: sql`excluded.city`, cuisine: sql`excluded.cuisine`,
      description: sql`excluded.description`, lat: sql`excluded.lat`, lng: sql`excluded.lng`,
      rating: sql`excluded.rating`, openHours: sql`excluded.open_hours`,
      isOpen: sql`excluded.is_open`, priceBand: sql`excluded.price_band`,
    },
  });

  // Insert dishes in chunks to stay under Postgres' parameter limit.
  for (let i = 0; i < dishes.length; i += 500) {
    await db.insert(schema.dishes).values(dishes.slice(i, i + 500).map((d) => ({
      id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type,
      jainFriendly: d.jain_friendly, spiceLevel: d.spice_level, allergens: d.allergens,
      price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
    }))).onConflictDoUpdate({
      target: schema.dishes.id,
      set: {
        restaurantId: sql`excluded.restaurant_id`, name: sql`excluded.name`, vegType: sql`excluded.veg_type`,
        jainFriendly: sql`excluded.jain_friendly`, spiceLevel: sql`excluded.spice_level`,
        allergens: sql`excluded.allergens`, price: sql`excluded.price`,
        prepMinutes: sql`excluded.prep_minutes`, rating: sql`excluded.rating`,
      },
    });
  }

  console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

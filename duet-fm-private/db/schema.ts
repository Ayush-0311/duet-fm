import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  code: text("code").primaryKey(),
  track: integer("track").notNull(),
  queue: text("queue"),
  host: text("host"),
  social: text("social"),
  controls: integer("controls").notNull().default(0),
  locked: integer("locked").notNull().default(0),
  videoId: text("videoId"),
  position: real("position").notNull(),
  playing: integer("playing").notNull(),
  updatedAt: integer("updatedAt").notNull(),
  revision: integer("revision").notNull(),
});

export const libraries = sqliteTable("libraries", {
  key: text("key").primaryKey(),
  data: text("data").notNull(),
  revision: integer("revision").notNull(),
  updatedAt: integer("updatedAt").notNull(),
});

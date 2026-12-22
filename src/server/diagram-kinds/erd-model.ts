import "server-only";

import { z } from "zod";
import {
  getGenerationProvider,
  getModel,
} from "~/server/generate/model-config";
import { generateStructuredOutput } from "~/server/generate/openai";
import type { ReadModelFiles } from "./erd";
import { entityKey, SchemaDraft } from "./schema-model";

/**
 * ORM model files (Django `models.py`, TypeORM and Sequelize models, Drizzle and Rails schemas and the like) have
 * no parser here, so one model call lists the entities and relationships they define. Every entity and
 * relationship must cite a file it was shown that names it, and every field must appear in its entity's file;
 * anything else is dropped. The result is drawn like a parsed schema and labelled as read by the model.
 */

/** Characters of model files sent in one call; files past it are left out and counted. */
const MAX_PROMPT_CHARS = 150_000;

const outputSchema = z.object({
  entities: z.array(
    z.object({
      name: z.string(),
      file: z.string(),
      fields: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          primaryKey: z.boolean(),
          unique: z.boolean(),
          nullable: z.boolean().nullable(),
        }),
      ),
    }),
  ),
  relationships: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      kind: z.enum(["many-to-one", "one-to-one", "many-to-many"]),
      fields: z.array(z.string()),
      label: z.string(),
      file: z.string(),
    }),
  ),
});

const SYSTEM_PROMPT = `You read ORM model and schema files and list the database entities they define.
Rules:
- Only entities, fields and relationships that the files state. Never add ones that are usual but not written.
- Use names exactly as written in the file: the class or table name for an entity, the attribute or column name for a field.
- "file" is the path, exactly as given, of the file that defines the entity or the relationship.
- A relationship goes "from" the entity that holds the reference "to" the entity it references. "fields" are the referencing fields on "from" as written, or empty for many-to-many.
- nullable is true or false only when the file says so; otherwise null.
- If the files define no database entities, return empty lists.`;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The name appears in the text as a whole word. */
export const namesWord = (text: string, name: string) =>
  name.length > 0 &&
  new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`).test(text);

export function readOrmFiles(params: {
  apiKey?: string;
  signal: AbortSignal;
}): ReadModelFiles {
  return async (files) => {
    const sent: { path: string; text: string }[] = [];
    let chars = 0;
    for (const file of files) {
      if (chars + file.text.length > MAX_PROMPT_CHARS) break;
      sent.push(file);
      chars += file.text.length;
    }
    if (sent.length === 0) return null;

    const provider = getGenerationProvider({ apiKey: params.apiKey });
    const model = getModel(provider);
    const { output } = await generateStructuredOutput({
      provider,
      model,
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: sent
        .map(({ path, text }) => `=== ${path} ===\n${text}`)
        .join("\n\n"),
      schema: outputSchema,
      schemaName: "sourcetour_erd",
      apiKey: params.apiKey,
      reasoningEffort: "low",
      signal: params.signal,
    });
    return {
      model,
      ...checkReading(output, sent),
      notSent: files.length - sent.length,
    };
  };
}

/** Keeps what the files sent back up, and counts what they do not. */
function checkReading(
  output: z.infer<typeof outputSchema>,
  sent: { path: string; text: string }[],
): { draft: SchemaDraft; dropped: number } {
  const text = new Map(sent.map(({ path, text }) => [path, text]));
  const draft = new SchemaDraft();
  let dropped = 0;

  for (const entity of output.entities) {
    const source = text.get(entity.file);
    const key = entityKey(null, entity.name);
    if (!source || !namesWord(source, entity.name) || draft.entities.has(key)) {
      dropped++;
      continue;
    }
    const fields = entity.fields.filter((field) =>
      namesWord(source, field.name),
    );
    draft.entities.set(key, {
      name: entity.name,
      schema: null,
      fields: fields.map((field) => ({
        name: field.name,
        type: field.type.slice(0, 40),
        nullable: field.nullable,
      })),
      primaryKey: fields
        .filter((field) => field.primaryKey)
        .map((field) => field.name),
      primaryKeyName: null,
      unique: fields
        .filter((field) => field.unique)
        .map((field) => ({ name: null, fields: [field.name] })),
      file: entity.file,
      source: "model",
      notes: [],
    });
  }

  for (const relationship of output.relationships) {
    const source = text.get(relationship.file);
    const from = draft.entities.get(entityKey(null, relationship.from));
    const to = draft.entities.get(entityKey(null, relationship.to));
    // The file it cites must define one of the two entities and name both, and the referencing fields must be
    // fields of `from`.
    if (
      !source ||
      !from ||
      !to ||
      (relationship.file !== from.file && relationship.file !== to.file) ||
      !namesWord(source, relationship.from) ||
      !namesWord(source, relationship.to)
    ) {
      dropped++;
      continue;
    }
    const label = relationship.label.trim() || relationship.fields.join(", ");
    if (relationship.kind === "many-to-many") {
      draft.manyToMany.push({
        a: entityKey(null, to.name),
        b: entityKey(null, from.name),
        label,
        file: relationship.file,
      });
      continue;
    }
    const fields = relationship.fields.filter((name) =>
      draft.field(from, name),
    );
    if (fields.length === 0) {
      dropped++;
      continue;
    }
    if (relationship.kind === "one-to-one")
      from.unique.push({ name: null, fields });
    draft.foreignKeys.push({
      name: null,
      from: entityKey(null, from.name),
      fields,
      to: { schema: null, name: to.name },
      references: [],
      label,
      file: relationship.file,
    });
  }
  return { draft, dropped };
}

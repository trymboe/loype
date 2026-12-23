"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient, getSessionUser } from "@/lib/db/server";
import { todayIn } from "@/lib/dates";
import { userTimezone } from "@/lib/user-tz";
import { syncStrengthSchedule } from "@/lib/strength/service";
import { importStrong, removeStrongImport, type StrongImportResult } from "@/lib/strength/strong-service";

const Input = z.object({
  csv: z.string().min(1).max(4_000_000),
  unit: z.enum(["kg", "lb"]),
  choices: z.record(z.string().max(200), z.string().max(80).nullable()),
});

function refresh() {
  for (const p of ["/strength", "/progress", "/activities"]) revalidatePath(p, "layout");
  revalidatePath("/plan");
  revalidatePath("/");
}

export async function importStrongAction(payload: unknown): Promise<{ error?: string; result?: StrongImportResult }> {
  const u = await getSessionUser();
  if (!u) return { error: "Sign in again to import." };
  const parsed = Input.safeParse(payload);
  if (!parsed.success) return { error: "This file can't be imported. It may be too large." };
  const db = createAdminClient();
  const tz = await userTimezone();
  try {
    const result = await importStrong(db, u.id, { ...parsed.data, tz });
    await syncStrengthSchedule(db, u.id, todayIn(tz)).catch(() => undefined);
    return { result };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The import didn't finish. Try again: workouts already saved are skipped." };
  } finally {
    refresh();
  }
}

export async function removeStrongAction(): Promise<{ error?: string; removed?: number }> {
  const u = await getSessionUser();
  if (!u) return { error: "Sign in again." };
  try {
    return { removed: await removeStrongImport(createAdminClient(), u.id) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not remove the imported workouts." };
  } finally {
    refresh();
  }
}

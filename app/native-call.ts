// Calls on the iPhone, as the system's own: the lock screen, the Dynamic Island, the car. Null in the repository:
// scripts/prepare-client-release.py puts the iPhone crate's Call in for the TestFlight build alone.
import type { CallLine } from "./call";
export const Call: CallLine | null = null;

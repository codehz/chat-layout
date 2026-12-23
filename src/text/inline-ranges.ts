import { joinAtomText } from "./inline-model";
import type {
  InlineAtom,
  PreparedInlineCursor,
  PreparedInlineLayout,
  PreparedInlineLineRange,
} from "./inline-model";

export function forEachAtomFromCursorToEnd(
  prepared: PreparedInlineLayout,
  start: PreparedInlineCursor,
  cb: (atom: InlineAtom) => void,
): void {
  for (
    let chunkIndex = start.chunkIndex;
    chunkIndex < prepared.chunks.length;
    chunkIndex += 1
  ) {
    const chunk = prepared.chunks[chunkIndex];
    if (chunk == null) {
      continue;
    }
    const chunkStart =
      chunkIndex === start.chunkIndex
        ? start
        : { chunkIndex, unitIndex: chunk.startUnit, atomIndex: 0 };
    const chunkEnd = { chunkIndex, unitIndex: chunk.endUnit, atomIndex: 0 };
    forEachAtomInRange(prepared, chunkStart, chunkEnd, cb);
  }
}

export function forEachAtomInRange(
  prepared: PreparedInlineLayout,
  start: PreparedInlineCursor,
  end: PreparedInlineCursor,
  cb: (atom: InlineAtom) => void,
): void {
  if (start.chunkIndex !== end.chunkIndex) {
    throw new Error("Atom range iteration only supports a single chunk.");
  }
  // The exclusive end may fall inside a later unit or just past the chunk.
  const limit = end.unitIndex + (end.atomIndex > 0 ? 1 : 0);
  for (let index = start.unitIndex; index < limit; index += 1) {
    const atoms = prepared.units[index]!.atoms;
    const from = index === start.unitIndex ? start.atomIndex : 0;
    const to = index === end.unitIndex ? end.atomIndex : atoms.length;
    for (let i = from; i < to; i += 1) cb(atoms[i]!);
  }
}

export function collectAtomsInRange(
  prepared: PreparedInlineLayout,
  start: PreparedInlineCursor,
  end: PreparedInlineCursor,
): InlineAtom[] {
  const atoms: InlineAtom[] = [];
  forEachAtomInRange(prepared, start, end, (atom) => atoms.push(atom));
  return atoms;
}

export function materializePreparedLineText(
  prepared: PreparedInlineLayout,
  line: PreparedInlineLineRange,
): string {
  let text = "";
  forEachAtomInRange(prepared, line.start, line.end, (atom) => {
    text += atom.text;
  });
  return text;
}

export function flattenPreparedLineAtoms(
  prepared: PreparedInlineLayout,
  line: PreparedInlineLineRange,
): InlineAtom[] {
  return collectAtomsInRange(prepared, line.start, line.end);
}

export function getPreparedUnits(
  prepared: PreparedInlineLayout,
): Array<{ text: string; width: number }> {
  const resolvedUnits: Array<{ text: string; width: number }> = [];
  for (let unitIndex = 0; unitIndex < prepared.units.length; unitIndex += 1) {
    const unit = prepared.units[unitIndex]!;
    if (unit.kind === "text" && unit.breakable) {
      for (let atomIndex = 0; atomIndex < unit.atoms.length; atomIndex += 1) {
        const atom = unit.atoms[atomIndex]!;
        resolvedUnits.push({
          text: atom.text,
          width: atom.width + atom.extraWidthAfter,
        });
      }
      continue;
    }
    const text = joinAtomText(unit.atoms);
    if (text.length === 0 && unit.width === 0) {
      continue;
    }
    resolvedUnits.push({ text, width: unit.width });
  }
  return resolvedUnits;
}

export function joinPreparedUnitText(
  units: ReadonlyArray<{ text: string; width: number }>,
  start: number,
  end: number,
): string {
  if (start >= end) {
    return "";
  }
  let text = "";
  for (let index = start; index < end; index += 1) {
    text += units[index]?.text ?? "";
  }
  return text;
}

export function measureAtomsWidth(atoms: readonly InlineAtom[]): number {
  let total = 0;
  for (let index = 0; index < atoms.length; index += 1) {
    const atom = atoms[index];
    if (atom != null) {
      total += atom.width + atom.extraWidthAfter;
    }
  }
  return total;
}

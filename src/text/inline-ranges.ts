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
  const from =
    (prepared.units[start.unitIndex]?.startAtom ?? prepared.atoms.length) +
    start.atomIndex;
  for (let i = from; i < prepared.atoms.length; i++) cb(prepared.atoms[i]!);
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
  const from =
    (prepared.units[start.unitIndex]?.startAtom ?? prepared.atoms.length) +
    start.atomIndex;
  const to =
    (prepared.units[end.unitIndex]?.startAtom ?? prepared.atoms.length) +
    end.atomIndex;
  for (let i = from; i < to; i++) cb(prepared.atoms[i]!);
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
      for (let i = unit.startAtom; i < unit.endAtom; i++) {
        const atom = prepared.atoms[i]!;
        resolvedUnits.push({
          text: atom.text,
          width: atom.width + atom.extraWidthAfter,
        });
      }
      continue;
    }
    const text = joinAtomText(prepared.atoms, unit.startAtom, unit.endAtom);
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

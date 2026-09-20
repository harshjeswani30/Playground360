/**
 * Spreadsheet formula engine.
 *
 * A real evaluator, not a lookup table: it tokenises, parses into an AST,
 * resolves references against a cell provider, and detects circular references
 * through the dependency chain rather than by guessing.
 *
 * Kept dependency-free and synchronous so the same code runs in the browser
 * (live recalculation while typing) and in the worker (export, AI analysis).
 */

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

export type CellValue = number | string | boolean | null | CellError;

export class CellError {
  constructor(
    readonly code: '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#N/A' | '#NUM!' | '#CYCLE!',
    readonly message?: string,
  ) {}

  toString(): string {
    return this.code;
  }
}

export const ERR = {
  div0: () => new CellError('#DIV/0!', 'Division by zero'),
  value: (message?: string) => new CellError('#VALUE!', message),
  ref: (message?: string) => new CellError('#REF!', message),
  name: (name: string) => new CellError('#NAME?', `Unknown function or name: ${name}`),
  na: (message?: string) => new CellError('#N/A', message),
  num: (message?: string) => new CellError('#NUM!', message),
  cycle: () => new CellError('#CYCLE!', 'Circular reference'),
};

export function isError(value: unknown): value is CellError {
  return value instanceof CellError;
}

// ---------------------------------------------------------------------------
// A1 addressing
// ---------------------------------------------------------------------------

export interface CellAddress {
  row: number; // 0-based
  col: number; // 0-based
}

export function columnToLetters(col: number): string {
  let out = '';
  let n = col;
  while (n >= 0) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function lettersToColumn(letters: string): number {
  let col = 0;
  for (const char of letters.toUpperCase()) {
    col = col * 26 + (char.charCodeAt(0) - 64);
  }
  return col - 1;
}

export function toA1(address: CellAddress): string {
  return `${columnToLetters(address.col)}${address.row + 1}`;
}

const A1_PATTERN = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i;

export function parseA1(reference: string): CellAddress | null {
  const match = A1_PATTERN.exec(reference.trim());
  if (!match) return null;
  const row = parseInt(match[2]!, 10) - 1;
  if (row < 0) return null;
  return { row, col: lettersToColumn(match[1]!) };
}

export interface CellRange {
  start: CellAddress;
  end: CellAddress;
}

export function parseRange(reference: string): CellRange | null {
  const [startRef, endRef] = reference.split(':');
  if (!startRef || !endRef) return null;
  const start = parseA1(startRef);
  const end = parseA1(endRef);
  if (!start || !end) return null;
  return {
    start: { row: Math.min(start.row, end.row), col: Math.min(start.col, end.col) },
    end: { row: Math.max(start.row, end.row), col: Math.max(start.col, end.col) },
  };
}

export function* iterateRange(range: CellRange): Generator<CellAddress> {
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let col = range.start.col; col <= range.end.col; col += 1) {
      yield { row, col };
    }
  }
}

/** Guards against a range so large it would hang the tab. */
const MAX_RANGE_CELLS = 250_000;

export function rangeSize(range: CellRange): number {
  return (range.end.row - range.start.row + 1) * (range.end.col - range.start.col + 1);
}

// ---------------------------------------------------------------------------
// Tokeniser
// ---------------------------------------------------------------------------

type TokenType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'ref'
  | 'range'
  | 'identifier'
  | 'operator'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
  position: number;
}

const OPERATORS = ['<=', '>=', '<>', '+', '-', '*', '/', '^', '&', '=', '<', '>', '%'];

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const char = input[i]!;

    if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
      i += 1;
      continue;
    }

    // String literal, with "" as an escaped quote.
    if (char === '"') {
      let value = '';
      let j = i + 1;
      while (j < input.length) {
        if (input[j] === '"') {
          if (input[j + 1] === '"') {
            value += '"';
            j += 2;
            continue;
          }
          break;
        }
        value += input[j];
        j += 1;
      }
      if (j >= input.length) throw ERR.value('Unterminated string');
      tokens.push({ type: 'string', value, position: i });
      i = j + 1;
      continue;
    }

    if (char >= '0' && char <= '9') {
      let j = i;
      while (j < input.length && /[0-9]/.test(input[j]!)) j += 1;
      if (input[j] === '.') {
        j += 1;
        while (j < input.length && /[0-9]/.test(input[j]!)) j += 1;
      }
      if (input[j] === 'e' || input[j] === 'E') {
        let k = j + 1;
        if (input[k] === '+' || input[k] === '-') k += 1;
        if (/[0-9]/.test(input[k] ?? '')) {
          j = k;
          while (j < input.length && /[0-9]/.test(input[j]!)) j += 1;
        }
      }
      tokens.push({ type: 'number', value: input.slice(i, j), position: i });
      i = j;
      continue;
    }

    // Leading '.' decimal, e.g. .5
    if (char === '.' && /[0-9]/.test(input[i + 1] ?? '')) {
      let j = i + 1;
      while (j < input.length && /[0-9]/.test(input[j]!)) j += 1;
      tokens.push({ type: 'number', value: input.slice(i, j), position: i });
      i = j;
      continue;
    }

    if (/[A-Za-z_$]/.test(char)) {
      let j = i;
      while (j < input.length && /[A-Za-z0-9_.$]/.test(input[j]!)) j += 1;
      let word = input.slice(i, j);

      // Range: A1:B10
      if (input[j] === ':') {
        let k = j + 1;
        while (k < input.length && /[A-Za-z0-9_$]/.test(input[k]!)) k += 1;
        const candidate = input.slice(i, k);
        if (parseRange(candidate)) {
          tokens.push({ type: 'range', value: candidate, position: i });
          i = k;
          continue;
        }
      }

      const upper = word.toUpperCase();
      if (upper === 'TRUE' || upper === 'FALSE') {
        tokens.push({ type: 'boolean', value: upper, position: i });
        i = j;
        continue;
      }

      if (parseA1(word)) {
        tokens.push({ type: 'ref', value: word, position: i });
        i = j;
        continue;
      }

      tokens.push({ type: 'identifier', value: upper, position: i });
      i = j;
      continue;
    }

    if (char === '(') {
      tokens.push({ type: 'lparen', value: '(', position: i });
      i += 1;
      continue;
    }
    if (char === ')') {
      tokens.push({ type: 'rparen', value: ')', position: i });
      i += 1;
      continue;
    }
    if (char === ',' || char === ';') {
      tokens.push({ type: 'comma', value: ',', position: i });
      i += 1;
      continue;
    }

    const twoChar = input.slice(i, i + 2);
    if (OPERATORS.includes(twoChar)) {
      tokens.push({ type: 'operator', value: twoChar, position: i });
      i += 2;
      continue;
    }
    if (OPERATORS.includes(char)) {
      tokens.push({ type: 'operator', value: char, position: i });
      i += 1;
      continue;
    }

    throw ERR.value(`Unexpected character "${char}"`);
  }

  tokens.push({ type: 'eof', value: '', position: input.length });
  return tokens;
}

// ---------------------------------------------------------------------------
// Parser (precedence climbing)
// ---------------------------------------------------------------------------

export type Node =
  | { kind: 'literal'; value: CellValue }
  | { kind: 'ref'; address: CellAddress }
  | { kind: 'range'; range: CellRange }
  | { kind: 'unary'; op: string; operand: Node }
  | { kind: 'binary'; op: string; left: Node; right: Node }
  | { kind: 'call'; name: string; args: Node[] };

const PRECEDENCE: Record<string, number> = {
  '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1,
  '&': 2,
  '+': 3, '-': 3,
  '*': 4, '/': 4,
  '^': 5,
};

class Parser {
  private position = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.position]!;
  }

  private next(): Token {
    return this.tokens[this.position++]!;
  }

  private expect(type: TokenType): Token {
    const token = this.next();
    if (token.type !== type) throw ERR.value(`Expected ${type} at position ${token.position}`);
    return token;
  }

  parse(): Node {
    const node = this.parseExpression(0);
    if (this.peek().type !== 'eof') {
      throw ERR.value(`Unexpected token "${this.peek().value}"`);
    }
    return node;
  }

  private parseExpression(minPrecedence: number): Node {
    let left = this.parseUnary();

    for (;;) {
      const token = this.peek();
      if (token.type !== 'operator') break;

      const precedence = PRECEDENCE[token.value];
      if (precedence === undefined || precedence < minPrecedence) break;

      this.next();
      // '^' is right-associative; everything else is left-associative.
      const nextMin = token.value === '^' ? precedence : precedence + 1;
      const right = this.parseExpression(nextMin);
      left = { kind: 'binary', op: token.value, left, right };
    }

    return left;
  }

  private parseUnary(): Node {
    const token = this.peek();

    if (token.type === 'operator' && (token.value === '-' || token.value === '+')) {
      this.next();
      return { kind: 'unary', op: token.value, operand: this.parseUnary() };
    }

    let node = this.parsePrimary();

    // Postfix percent: 50% → 0.5
    while (this.peek().type === 'operator' && this.peek().value === '%') {
      this.next();
      node = { kind: 'unary', op: '%', operand: node };
    }

    return node;
  }

  private parsePrimary(): Node {
    const token = this.next();

    switch (token.type) {
      case 'number':
        return { kind: 'literal', value: Number(token.value) };
      case 'string':
        return { kind: 'literal', value: token.value };
      case 'boolean':
        return { kind: 'literal', value: token.value === 'TRUE' };
      case 'ref': {
        const address = parseA1(token.value);
        if (!address) throw ERR.ref(token.value);
        return { kind: 'ref', address };
      }
      case 'range': {
        const range = parseRange(token.value);
        if (!range) throw ERR.ref(token.value);
        return { kind: 'range', range };
      }
      case 'lparen': {
        const node = this.parseExpression(0);
        this.expect('rparen');
        return node;
      }
      case 'identifier': {
        if (this.peek().type === 'lparen') {
          this.next();
          const args: Node[] = [];
          if (this.peek().type !== 'rparen') {
            for (;;) {
              args.push(this.parseExpression(0));
              if (this.peek().type === 'comma') {
                this.next();
                continue;
              }
              break;
            }
          }
          this.expect('rparen');
          return { kind: 'call', name: token.value, args };
        }
        throw ERR.name(token.value);
      }
      default:
        throw ERR.value(`Unexpected token "${token.value}"`);
    }
  }
}

export function parseFormula(formula: string): Node {
  const body = formula.startsWith('=') ? formula.slice(1) : formula;
  if (body.trim() === '') return { kind: 'literal', value: null };
  return new Parser(tokenize(body)).parse();
}

// ---------------------------------------------------------------------------
// Coercion
// ---------------------------------------------------------------------------

export function toNumber(value: CellValue): number | CellError {
  if (value === null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : ERR.num();
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (isError(value)) return value;

  const trimmed = value.trim();
  if (trimmed === '') return 0;
  // Reject partial parses: "12abc" is a value error, not 12.
  const parsed = Number(trimmed.replace(/,/g, ''));
  if (Number.isNaN(parsed)) return ERR.value(`"${value}" is not a number`);
  return parsed;
}

export function toText(value: CellValue): string {
  if (value === null) return '';
  if (isError(value)) return value.code;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(10)));
  }
  return value;
}

export function toBoolean(value: CellValue): boolean | CellError {
  if (value === null || value === '') return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (isError(value)) return value;
  const upper = value.trim().toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  return ERR.value(`"${value}" is not a logical value`);
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export interface EvaluationContext {
  /** Returns the *computed* value of a cell, resolving formulas recursively. */
  getCellValue(address: CellAddress): CellValue;
  /** Currently-evaluating cells, used for cycle detection. */
  visiting: Set<string>;
}

/**
 * Flattened argument.
 *
 * Ranges keep their rectangular shape (`rows`/`cols`) as well as the flat value
 * list, because lookup functions need 2D addressing while aggregates only need
 * the flat list.
 */
type Arg =
  | { kind: 'value'; value: CellValue }
  | { kind: 'range'; values: CellValue[]; rows: number; cols: number };

function evaluateArg(node: Node, context: EvaluationContext): Arg {
  if (node.kind === 'range') {
    if (rangeSize(node.range) > MAX_RANGE_CELLS) {
      return { kind: 'value', value: ERR.num('Range too large') };
    }
    const values: CellValue[] = [];
    for (const address of iterateRange(node.range)) values.push(context.getCellValue(address));
    return {
      kind: 'range',
      values,
      rows: node.range.end.row - node.range.start.row + 1,
      cols: node.range.end.col - node.range.start.col + 1,
    };
  }
  return { kind: 'value', value: evaluateNode(node, context) };
}

/** Reads a range argument as a 2D grid: `grid[row][col]`. */
function asGrid(arg: Arg): CellValue[][] | null {
  if (arg.kind !== 'range') return null;
  const grid: CellValue[][] = [];
  for (let row = 0; row < arg.rows; row += 1) {
    grid.push(arg.values.slice(row * arg.cols, (row + 1) * arg.cols));
  }
  return grid;
}

function flatten(args: Arg[]): CellValue[] {
  const out: CellValue[] = [];
  for (const arg of args) {
    if (arg.kind === 'range') out.push(...arg.values);
    else out.push(arg.value);
  }
  return out;
}

/** Numeric arguments, ignoring blanks and text the way spreadsheets do. */
function numericValues(args: Arg[]): number[] | CellError {
  const out: number[] = [];
  for (const arg of args) {
    if (arg.kind === 'range') {
      // Ranges skip text and blanks silently — matches SUM/AVERAGE semantics.
      for (const value of arg.values) {
        if (isError(value)) return value;
        if (typeof value === 'number') out.push(value);
        else if (typeof value === 'boolean') continue;
      }
    } else {
      // A direct argument must be coercible; SUM("abc") is an error.
      const number = toNumber(arg.value);
      if (isError(number)) return number;
      out.push(number);
    }
  }
  return out;
}

export function evaluateNode(node: Node, context: EvaluationContext): CellValue {
  switch (node.kind) {
    case 'literal':
      return node.value;

    case 'ref':
      return context.getCellValue(node.address);

    case 'range': {
      // A bare range in scalar position collapses to its first cell.
      const first = context.getCellValue(node.range.start);
      return first;
    }

    case 'unary': {
      if (node.op === '%') {
        const value = toNumber(evaluateNode(node.operand, context));
        return isError(value) ? value : value / 100;
      }
      const value = toNumber(evaluateNode(node.operand, context));
      if (isError(value)) return value;
      return node.op === '-' ? -value : value;
    }

    case 'binary':
      return evaluateBinary(node, context);

    case 'call': {
      const fn = FUNCTIONS[node.name];
      if (!fn) return ERR.name(node.name);
      const args = node.args.map((arg) => evaluateArg(arg, context));
      // Propagate the first error argument, except for error-handling functions.
      if (!ERROR_TOLERANT.has(node.name)) {
        for (const value of flatten(args)) {
          if (isError(value)) return value;
        }
      }
      try {
        return fn(args, context);
      } catch (error) {
        return isError(error) ? error : ERR.value(error instanceof Error ? error.message : undefined);
      }
    }
  }
}

function evaluateBinary(
  node: Extract<Node, { kind: 'binary' }>,
  context: EvaluationContext,
): CellValue {
  const left = evaluateNode(node.left, context);
  if (isError(left)) return left;
  const right = evaluateNode(node.right, context);
  if (isError(right)) return right;

  switch (node.op) {
    case '&':
      return toText(left) + toText(right);

    case '+':
    case '-':
    case '*':
    case '/':
    case '^': {
      const a = toNumber(left);
      if (isError(a)) return a;
      const b = toNumber(right);
      if (isError(b)) return b;

      switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? ERR.div0() : a / b;
        case '^': {
          const result = a ** b;
          return Number.isFinite(result) ? result : ERR.num();
        }
      }
      return ERR.value();
    }

    case '=':
    case '<>':
    case '<':
    case '>':
    case '<=':
    case '>=': {
      const comparison = compareValues(left, right);
      if (isError(comparison)) return comparison;
      switch (node.op) {
        case '=': return comparison === 0;
        case '<>': return comparison !== 0;
        case '<': return comparison < 0;
        case '>': return comparison > 0;
        case '<=': return comparison <= 0;
        case '>=': return comparison >= 0;
      }
      return ERR.value();
    }

    default:
      return ERR.value(`Unknown operator ${node.op}`);
  }
}

function compareValues(left: CellValue, right: CellValue): number | CellError {
  const leftBlank = left === null || left === '';
  const rightBlank = right === null || right === '';
  if (leftBlank && rightBlank) return 0;

  if (typeof left === 'number' || typeof right === 'number') {
    const a = toNumber(left);
    const b = toNumber(right);
    if (isError(a)) return a;
    if (isError(b)) return b;
    return a === b ? 0 : a < b ? -1 : 1;
  }

  if (typeof left === 'boolean' || typeof right === 'boolean') {
    const a = toBoolean(left);
    const b = toBoolean(right);
    if (isError(a)) return a;
    if (isError(b)) return b;
    return a === b ? 0 : a ? 1 : -1;
  }

  const a = toText(left).toLowerCase();
  const b = toText(right).toLowerCase();
  return a === b ? 0 : a < b ? -1 : 1;
}

// ---------------------------------------------------------------------------
// Function library
// ---------------------------------------------------------------------------

type FunctionImpl = (args: Arg[], context: EvaluationContext) => CellValue;

/** Functions that must see error arguments rather than propagating them. */
const ERROR_TOLERANT = new Set(['IFERROR', 'IFNA', 'ISERROR', 'ISERR', 'ISNA', 'ISBLANK', 'COUNT', 'COUNTA']);

function requireArgs(args: Arg[], min: number, max = Infinity): void {
  if (args.length < min || args.length > max) {
    throw ERR.value(`Expected between ${min} and ${max === Infinity ? '∞' : max} arguments`);
  }
}

function scalar(arg: Arg | undefined): CellValue {
  if (!arg) return null;
  if (arg.kind === 'value') return arg.value;
  return arg.values[0] ?? null;
}

/** Matches a criteria expression such as ">10", "<>x", "apple". */
function matchesCriteria(value: CellValue, criteria: CellValue): boolean {
  const text = toText(criteria).trim();
  const operatorMatch = /^(<=|>=|<>|<|>|=)(.*)$/.exec(text);

  if (operatorMatch) {
    const [, operator, operandText] = operatorMatch as unknown as [string, string, string];
    const operand: CellValue =
      operandText.trim() === ''
        ? null
        : Number.isNaN(Number(operandText))
          ? operandText
          : Number(operandText);
    const comparison = compareValues(value, operand);
    if (isError(comparison)) return false;
    switch (operator) {
      case '=': return comparison === 0;
      case '<>': return comparison !== 0;
      case '<': return comparison < 0;
      case '>': return comparison > 0;
      case '<=': return comparison <= 0;
      case '>=': return comparison >= 0;
    }
  }

  // Wildcard support: * and ?
  if (text.includes('*') || text.includes('?')) {
    const pattern = new RegExp(
      `^${text.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`,
      'i',
    );
    return pattern.test(toText(value));
  }

  return compareValues(value, criteria) === 0;
}

export const FUNCTIONS: Record<string, FunctionImpl> = {
  // ---- math -------------------------------------------------------------
  SUM: (args) => {
    const numbers = numericValues(args);
    return isError(numbers) ? numbers : numbers.reduce((total, n) => total + n, 0);
  },
  PRODUCT: (args) => {
    const numbers = numericValues(args);
    if (isError(numbers)) return numbers;
    return numbers.length === 0 ? 0 : numbers.reduce((total, n) => total * n, 1);
  },
  AVERAGE: (args) => {
    const numbers = numericValues(args);
    if (isError(numbers)) return numbers;
    return numbers.length === 0 ? ERR.div0() : numbers.reduce((t, n) => t + n, 0) / numbers.length;
  },
  MIN: (args) => {
    const numbers = numericValues(args);
    if (isError(numbers)) return numbers;
    return numbers.length === 0 ? 0 : Math.min(...numbers);
  },
  MAX: (args) => {
    const numbers = numericValues(args);
    if (isError(numbers)) return numbers;
    return numbers.length === 0 ? 0 : Math.max(...numbers);
  },
  MEDIAN: (args) => {
    const numbers = numericValues(args);
    if (isError(numbers)) return numbers;
    if (numbers.length === 0) return ERR.num();
    const sorted = [...numbers].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
  },
  STDEV: (args) => {
    const numbers = numericValues(args);
    if (isError(numbers)) return numbers;
    if (numbers.length < 2) return ERR.div0();
    const mean = numbers.reduce((t, n) => t + n, 0) / numbers.length;
    const variance = numbers.reduce((t, n) => t + (n - mean) ** 2, 0) / (numbers.length - 1);
    return Math.sqrt(variance);
  },
  ABS: (args) => { requireArgs(args, 1, 1); const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.abs(n); },
  SQRT: (args) => {
    requireArgs(args, 1, 1);
    const n = toNumber(scalar(args[0]));
    if (isError(n)) return n;
    return n < 0 ? ERR.num('SQRT of a negative number') : Math.sqrt(n);
  },
  POWER: (args) => {
    requireArgs(args, 2, 2);
    const base = toNumber(scalar(args[0]));
    if (isError(base)) return base;
    const exponent = toNumber(scalar(args[1]));
    if (isError(exponent)) return exponent;
    const result = base ** exponent;
    return Number.isFinite(result) ? result : ERR.num();
  },
  MOD: (args) => {
    requireArgs(args, 2, 2);
    const a = toNumber(scalar(args[0]));
    if (isError(a)) return a;
    const b = toNumber(scalar(args[1]));
    if (isError(b)) return b;
    return b === 0 ? ERR.div0() : a - b * Math.floor(a / b);
  },
  ROUND: (args) => {
    requireArgs(args, 1, 2);
    const value = toNumber(scalar(args[0]));
    if (isError(value)) return value;
    const digits = args[1] ? toNumber(scalar(args[1])) : 0;
    if (isError(digits)) return digits;
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  },
  ROUNDUP: (args) => {
    const value = toNumber(scalar(args[0]));
    if (isError(value)) return value;
    const digits = args[1] ? toNumber(scalar(args[1])) : 0;
    if (isError(digits)) return digits;
    const factor = 10 ** digits;
    return (value < 0 ? Math.floor(value * factor) : Math.ceil(value * factor)) / factor;
  },
  ROUNDDOWN: (args) => {
    const value = toNumber(scalar(args[0]));
    if (isError(value)) return value;
    const digits = args[1] ? toNumber(scalar(args[1])) : 0;
    if (isError(digits)) return digits;
    const factor = 10 ** digits;
    return (value < 0 ? Math.ceil(value * factor) : Math.floor(value * factor)) / factor;
  },
  FLOOR: (args) => { const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.floor(n); },
  CEILING: (args) => { const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.ceil(n); },
  INT: (args) => { const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.floor(n); },
  SIGN: (args) => { const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.sign(n); },
  EXP: (args) => { const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.exp(n); },
  LN: (args) => {
    const n = toNumber(scalar(args[0]));
    if (isError(n)) return n;
    return n <= 0 ? ERR.num() : Math.log(n);
  },
  LOG10: (args) => {
    const n = toNumber(scalar(args[0]));
    if (isError(n)) return n;
    return n <= 0 ? ERR.num() : Math.log10(n);
  },
  PI: () => Math.PI,
  SIN: (args) => { const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.sin(n); },
  COS: (args) => { const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.cos(n); },
  TAN: (args) => { const n = toNumber(scalar(args[0])); return isError(n) ? n : Math.tan(n); },

  // ---- counting ----------------------------------------------------------
  COUNT: (args) => flatten(args).filter((value) => typeof value === 'number').length,
  COUNTA: (args) => flatten(args).filter((value) => value !== null && value !== '').length,
  COUNTBLANK: (args) => flatten(args).filter((value) => value === null || value === '').length,
  COUNTIF: (args) => {
    requireArgs(args, 2, 2);
    const criteria = scalar(args[1]);
    const values = args[0]!.kind === 'range' ? args[0]!.values : [scalar(args[0])];
    return values.filter((value) => matchesCriteria(value, criteria)).length;
  },
  SUMIF: (args) => {
    requireArgs(args, 2, 3);
    const criteriaValues = args[0]!.kind === 'range' ? args[0]!.values : [scalar(args[0])];
    const criteria = scalar(args[1]);
    const sumValues =
      args[2] && args[2].kind === 'range' ? args[2].values : criteriaValues;

    let total = 0;
    for (let i = 0; i < criteriaValues.length; i += 1) {
      if (!matchesCriteria(criteriaValues[i]!, criteria)) continue;
      const value = sumValues[i];
      if (typeof value === 'number') total += value;
    }
    return total;
  },
  AVERAGEIF: (args) => {
    requireArgs(args, 2, 3);
    const criteriaValues = args[0]!.kind === 'range' ? args[0]!.values : [scalar(args[0])];
    const criteria = scalar(args[1]);
    const avgValues = args[2] && args[2].kind === 'range' ? args[2].values : criteriaValues;

    let total = 0;
    let count = 0;
    for (let i = 0; i < criteriaValues.length; i += 1) {
      if (!matchesCriteria(criteriaValues[i]!, criteria)) continue;
      const value = avgValues[i];
      if (typeof value === 'number') {
        total += value;
        count += 1;
      }
    }
    return count === 0 ? ERR.div0() : total / count;
  },

  // ---- logic --------------------------------------------------------------
  IF: (args) => {
    requireArgs(args, 2, 3);
    const condition = toBoolean(scalar(args[0]));
    if (isError(condition)) return condition;
    if (condition) return scalar(args[1]);
    return args[2] ? scalar(args[2]) : false;
  },
  IFERROR: (args) => {
    requireArgs(args, 2, 2);
    const value = scalar(args[0]);
    return isError(value) ? scalar(args[1]) : value;
  },
  IFNA: (args) => {
    requireArgs(args, 2, 2);
    const value = scalar(args[0]);
    return isError(value) && value.code === '#N/A' ? scalar(args[1]) : value;
  },
  AND: (args) => {
    const values = flatten(args);
    for (const value of values) {
      const bool = toBoolean(value);
      if (isError(bool)) return bool;
      if (!bool) return false;
    }
    return true;
  },
  OR: (args) => {
    const values = flatten(args);
    for (const value of values) {
      const bool = toBoolean(value);
      if (isError(bool)) return bool;
      if (bool) return true;
    }
    return false;
  },
  NOT: (args) => {
    requireArgs(args, 1, 1);
    const bool = toBoolean(scalar(args[0]));
    return isError(bool) ? bool : !bool;
  },
  TRUE: () => true,
  FALSE: () => false,
  ISERROR: (args) => isError(scalar(args[0])),
  ISERR: (args) => { const v = scalar(args[0]); return isError(v) && v.code !== '#N/A'; },
  ISNA: (args) => { const v = scalar(args[0]); return isError(v) && v.code === '#N/A'; },
  ISBLANK: (args) => { const v = scalar(args[0]); return v === null || v === ''; },
  ISNUMBER: (args) => typeof scalar(args[0]) === 'number',
  ISTEXT: (args) => typeof scalar(args[0]) === 'string',

  // ---- text ---------------------------------------------------------------
  CONCAT: (args) => flatten(args).map(toText).join(''),
  CONCATENATE: (args) => flatten(args).map(toText).join(''),
  TEXTJOIN: (args) => {
    requireArgs(args, 3);
    const delimiter = toText(scalar(args[0]));
    const ignoreEmpty = toBoolean(scalar(args[1]));
    if (isError(ignoreEmpty)) return ignoreEmpty;
    const values = flatten(args.slice(2)).map(toText);
    return (ignoreEmpty ? values.filter((value) => value !== '') : values).join(delimiter);
  },
  LEN: (args) => toText(scalar(args[0])).length,
  LEFT: (args) => {
    const text = toText(scalar(args[0]));
    const count = args[1] ? toNumber(scalar(args[1])) : 1;
    return isError(count) ? count : text.slice(0, Math.max(0, count));
  },
  RIGHT: (args) => {
    const text = toText(scalar(args[0]));
    const count = args[1] ? toNumber(scalar(args[1])) : 1;
    if (isError(count)) return count;
    return count <= 0 ? '' : text.slice(-count);
  },
  MID: (args) => {
    requireArgs(args, 3, 3);
    const text = toText(scalar(args[0]));
    const start = toNumber(scalar(args[1]));
    if (isError(start)) return start;
    const count = toNumber(scalar(args[2]));
    if (isError(count)) return count;
    return text.slice(Math.max(0, start - 1), Math.max(0, start - 1) + Math.max(0, count));
  },
  UPPER: (args) => toText(scalar(args[0])).toUpperCase(),
  LOWER: (args) => toText(scalar(args[0])).toLowerCase(),
  PROPER: (args) =>
    toText(scalar(args[0])).replace(/\w\S*/g, (word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase()),
  TRIM: (args) => toText(scalar(args[0])).trim().replace(/\s+/g, ' '),
  SUBSTITUTE: (args) => {
    requireArgs(args, 3, 3);
    return toText(scalar(args[0])).split(toText(scalar(args[1]))).join(toText(scalar(args[2])));
  },
  FIND: (args) => {
    requireArgs(args, 2, 3);
    const needle = toText(scalar(args[0]));
    const haystack = toText(scalar(args[1]));
    const index = haystack.indexOf(needle);
    return index === -1 ? ERR.value('Text not found') : index + 1;
  },
  VALUE: (args) => toNumber(scalar(args[0])),
  TEXT: (args) => toText(scalar(args[0])),

  // ---- lookup -------------------------------------------------------------
  VLOOKUP: (args) => {
    requireArgs(args, 3, 4);
    const needle = scalar(args[0]);
    const grid = asGrid(args[1]!);
    if (!grid) return ERR.ref('VLOOKUP needs a range as its second argument');

    const columnIndex = toNumber(scalar(args[2]));
    if (isError(columnIndex)) return columnIndex;
    if (columnIndex < 1 || columnIndex > (grid[0]?.length ?? 0)) {
      return ERR.ref('VLOOKUP column index is outside the range');
    }

    // Default to approximate match, like every mainstream spreadsheet.
    const approximate = args[3] ? toBoolean(scalar(args[3])) : true;
    if (isError(approximate)) return approximate;

    if (!approximate) {
      for (const row of grid) {
        if (compareValues(row[0] ?? null, needle) === 0) return row[columnIndex - 1] ?? null;
      }
      return ERR.na('Value not found');
    }

    // Approximate match requires the first column to be sorted ascending; walk
    // until we pass the needle and take the previous row.
    let best: CellValue[] | null = null;
    for (const row of grid) {
      const comparison = compareValues(row[0] ?? null, needle);
      if (isError(comparison)) continue;
      if (comparison <= 0) best = row;
      else break;
    }
    return best ? (best[columnIndex - 1] ?? null) : ERR.na('Value not found');
  },
  HLOOKUP: (args) => {
    requireArgs(args, 3, 4);
    const needle = scalar(args[0]);
    const grid = asGrid(args[1]!);
    if (!grid || grid.length === 0) return ERR.ref('HLOOKUP needs a range');

    const rowIndex = toNumber(scalar(args[2]));
    if (isError(rowIndex)) return rowIndex;
    if (rowIndex < 1 || rowIndex > grid.length) return ERR.ref('HLOOKUP row index is outside the range');

    const header = grid[0]!;
    for (let col = 0; col < header.length; col += 1) {
      if (compareValues(header[col] ?? null, needle) === 0) {
        return grid[rowIndex - 1]?.[col] ?? null;
      }
    }
    return ERR.na('Value not found');
  },
  INDEX: (args) => {
    requireArgs(args, 2, 3);
    const arg = args[0];
    if (!arg || arg.kind !== 'range') return ERR.ref('INDEX needs a range');

    const rowIndex = toNumber(scalar(args[1]));
    if (isError(rowIndex)) return rowIndex;

    // Two-argument form on a single row/column behaves as a linear index.
    if (!args[2]) {
      if (arg.rows === 1 || arg.cols === 1) {
        return arg.values[rowIndex - 1] ?? ERR.ref('Index out of range');
      }
      return ERR.ref('INDEX needs a column argument for a 2D range');
    }

    const colIndex = toNumber(scalar(args[2]));
    if (isError(colIndex)) return colIndex;
    if (rowIndex < 1 || rowIndex > arg.rows || colIndex < 1 || colIndex > arg.cols) {
      return ERR.ref('Index out of range');
    }
    return arg.values[(rowIndex - 1) * arg.cols + (colIndex - 1)] ?? null;
  },
  MATCH: (args) => {
    requireArgs(args, 2, 3);
    const needle = scalar(args[0]);
    const range = args[1];
    if (!range || range.kind !== 'range') return ERR.ref('MATCH needs a range');
    const position = range.values.findIndex((value) => compareValues(value, needle) === 0);
    return position === -1 ? ERR.na('Value not found') : position + 1;
  },
  ROWS: (args) => (args[0]?.kind === 'range' ? args[0].rows : 1),
  COLUMNS: (args) => (args[0]?.kind === 'range' ? args[0].cols : 1),
};

/** Sorted list of supported function names, for autocomplete. */
export const FUNCTION_NAMES: readonly string[] = Object.keys(FUNCTIONS).sort();

// ---------------------------------------------------------------------------
// Dependency extraction
// ---------------------------------------------------------------------------

/** Every cell address a formula reads, used to build the recalculation graph. */
export function extractDependencies(node: Node, into: Set<string> = new Set()): Set<string> {
  switch (node.kind) {
    case 'ref':
      into.add(toA1(node.address));
      break;
    case 'range':
      if (rangeSize(node.range) <= MAX_RANGE_CELLS) {
        for (const address of iterateRange(node.range)) into.add(toA1(address));
      }
      break;
    case 'unary':
      extractDependencies(node.operand, into);
      break;
    case 'binary':
      extractDependencies(node.left, into);
      extractDependencies(node.right, into);
      break;
    case 'call':
      for (const arg of node.args) extractDependencies(arg, into);
      break;
    case 'literal':
      break;
  }
  return into;
}

/** Parses and evaluates in one step. Errors become error values, never throws. */
export function evaluateFormula(formula: string, context: EvaluationContext): CellValue {
  try {
    return evaluateNode(parseFormula(formula), context);
  } catch (error) {
    return isError(error) ? error : ERR.value(error instanceof Error ? error.message : undefined);
  }
}

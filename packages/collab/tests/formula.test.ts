import { describe, expect, it } from 'vitest';
import {
  columnToLetters,
  evaluateFormula,
  isError,
  lettersToColumn,
  parseA1,
  parseFormula,
  parseRange,
  toA1,
  toNumber,
  toText,
  extractDependencies,
  type CellValue,
  type EvaluationContext,
} from '../src/formula.js';

/** Builds an evaluation context from a plain A1 → value map. */
function contextOf(cells: Record<string, CellValue>): EvaluationContext {
  return {
    getCellValue: (address) => cells[toA1(address)] ?? null,
    visiting: new Set(),
  };
}

function evaluate(formula: string, cells: Record<string, CellValue> = {}): CellValue {
  return evaluateFormula(formula, contextOf(cells));
}

describe('A1 addressing', () => {
  it('converts columns to letters and back', () => {
    expect(columnToLetters(0)).toBe('A');
    expect(columnToLetters(25)).toBe('Z');
    expect(columnToLetters(26)).toBe('AA');
    expect(columnToLetters(701)).toBe('ZZ');
    expect(columnToLetters(702)).toBe('AAA');

    for (const col of [0, 1, 25, 26, 51, 52, 700, 701, 702, 1000]) {
      expect(lettersToColumn(columnToLetters(col))).toBe(col);
    }
  });

  it('parses A1 references including absolute markers', () => {
    expect(parseA1('A1')).toEqual({ row: 0, col: 0 });
    expect(parseA1('B10')).toEqual({ row: 9, col: 1 });
    expect(parseA1('$C$3')).toEqual({ row: 2, col: 2 });
    expect(parseA1('AA100')).toEqual({ row: 99, col: 26 });
    expect(parseA1('not-a-ref')).toBeNull();
    expect(parseA1('A0')).toBeNull();
  });

  it('normalises reversed ranges', () => {
    expect(parseRange('B5:A1')).toEqual({ start: { row: 0, col: 0 }, end: { row: 4, col: 1 } });
  });
});

describe('arithmetic', () => {
  it('evaluates basic expressions', () => {
    expect(evaluate('=1+2')).toBe(3);
    expect(evaluate('=10-4')).toBe(6);
    expect(evaluate('=6*7')).toBe(42);
    expect(evaluate('=10/4')).toBe(2.5);
  });

  it('respects operator precedence', () => {
    expect(evaluate('=2+3*4')).toBe(14);
    expect(evaluate('=(2+3)*4')).toBe(20);
    expect(evaluate('=2+3*4-6/2')).toBe(11);
  });

  it('treats ^ as right-associative', () => {
    // 2^(3^2) = 512, not (2^3)^2 = 64.
    expect(evaluate('=2^3^2')).toBe(512);
  });

  it('handles unary minus and percent', () => {
    expect(evaluate('=-5')).toBe(-5);
    expect(evaluate('=-2^2')).toBe(4); // (-2)^2 — unary binds tighter here
    expect(evaluate('=50%')).toBe(0.5);
    expect(evaluate('=200%*3')).toBe(6);
  });

  it('returns #DIV/0! rather than Infinity', () => {
    const result = evaluate('=1/0');
    expect(isError(result)).toBe(true);
    expect(String(result)).toBe('#DIV/0!');
  });

  it('parses scientific notation and decimals', () => {
    expect(evaluate('=1.5e3')).toBe(1500);
    expect(evaluate('=.5+.5')).toBe(1);
  });
});

describe('references', () => {
  it('reads a single cell', () => {
    expect(evaluate('=A1', { A1: 42 })).toBe(42);
    expect(evaluate('=A1*2', { A1: 21 })).toBe(42);
  });

  it('treats a blank cell as zero in arithmetic', () => {
    expect(evaluate('=A1+5', {})).toBe(5);
  });

  it('sums a range', () => {
    expect(evaluate('=SUM(A1:A3)', { A1: 1, A2: 2, A3: 3 })).toBe(6);
  });

  it('ignores text inside a summed range', () => {
    expect(evaluate('=SUM(A1:A3)', { A1: 10, A2: 'hello', A3: 5 })).toBe(15);
  });

  it('propagates an error from a referenced cell', () => {
    const result = evaluate('=A1+1', { A1: evaluate('=1/0') });
    expect(String(result)).toBe('#DIV/0!');
  });
});

describe('text operations', () => {
  it('concatenates with &', () => {
    expect(evaluate('="Hello "&"world"')).toBe('Hello world');
    expect(evaluate('=A1&" "&B1', { A1: 'Newton', B1: 'Law' })).toBe('Newton Law');
  });

  it('handles escaped quotes in string literals', () => {
    expect(evaluate('="say ""hi"""')).toBe('say "hi"');
  });

  it('implements the common text functions', () => {
    expect(evaluate('=UPPER("abc")')).toBe('ABC');
    expect(evaluate('=LOWER("ABC")')).toBe('abc');
    expect(evaluate('=PROPER("hello world")')).toBe('Hello World');
    expect(evaluate('=LEN("hello")')).toBe(5);
    expect(evaluate('=LEFT("playground",4)')).toBe('play');
    expect(evaluate('=RIGHT("playground",6)')).toBe('ground');
    expect(evaluate('=MID("playground",5,6)')).toBe('ground');
    expect(evaluate('=TRIM("  a   b  ")')).toBe('a b');
    expect(evaluate('=SUBSTITUTE("a-b-c","-","+")')).toBe('a+b+c');
    expect(evaluate('=TEXTJOIN(", ",TRUE,"a","","b")')).toBe('a, b');
  });
});

describe('logic', () => {
  it('evaluates IF both ways', () => {
    expect(evaluate('=IF(A1>10,"big","small")', { A1: 20 })).toBe('big');
    expect(evaluate('=IF(A1>10,"big","small")', { A1: 5 })).toBe('small');
    expect(evaluate('=IF(TRUE,1)')).toBe(1);
    expect(evaluate('=IF(FALSE,1)')).toBe(false);
  });

  it('evaluates comparisons', () => {
    expect(evaluate('=1=1')).toBe(true);
    expect(evaluate('=1<>2')).toBe(true);
    expect(evaluate('=2>=2')).toBe(true);
    expect(evaluate('="a"<"b"')).toBe(true);
  });

  it('evaluates AND / OR / NOT', () => {
    expect(evaluate('=AND(TRUE,TRUE)')).toBe(true);
    expect(evaluate('=AND(TRUE,FALSE)')).toBe(false);
    expect(evaluate('=OR(FALSE,TRUE)')).toBe(true);
    expect(evaluate('=NOT(TRUE)')).toBe(false);
    expect(evaluate('=AND(A1:A3)', { A1: true, A2: true, A3: false })).toBe(false);
  });

  it('catches errors with IFERROR', () => {
    expect(evaluate('=IFERROR(1/0,"safe")')).toBe('safe');
    expect(evaluate('=IFERROR(10,"safe")')).toBe(10);
  });

  it('implements the IS* predicates', () => {
    expect(evaluate('=ISERROR(1/0)')).toBe(true);
    expect(evaluate('=ISERROR(1)')).toBe(false);
    expect(evaluate('=ISNUMBER(A1)', { A1: 5 })).toBe(true);
    expect(evaluate('=ISTEXT(A1)', { A1: 'x' })).toBe(true);
    expect(evaluate('=ISBLANK(A1)', {})).toBe(true);
  });
});

describe('statistics and counting', () => {
  const cells = { A1: 10, A2: 20, A3: 30, A4: null, A5: 'text' };

  it('averages only the numeric cells', () => {
    expect(evaluate('=AVERAGE(A1:A5)', cells)).toBe(20);
  });

  it('counts numbers, non-blanks and blanks separately', () => {
    expect(evaluate('=COUNT(A1:A5)', cells)).toBe(3);
    expect(evaluate('=COUNTA(A1:A5)', cells)).toBe(4);
    expect(evaluate('=COUNTBLANK(A1:A5)', cells)).toBe(1);
  });

  it('returns #DIV/0! when averaging nothing', () => {
    expect(String(evaluate('=AVERAGE(A1:A3)', {}))).toBe('#DIV/0!');
  });

  it('computes MIN, MAX and MEDIAN', () => {
    expect(evaluate('=MIN(A1:A3)', cells)).toBe(10);
    expect(evaluate('=MAX(A1:A3)', cells)).toBe(30);
    expect(evaluate('=MEDIAN(A1:A3)', cells)).toBe(20);
  });

  it('computes a sample standard deviation', () => {
    const result = evaluate('=STDEV(A1:A3)', cells) as number;
    expect(result).toBeCloseTo(10, 6);
  });

  it('applies criteria in COUNTIF and SUMIF', () => {
    expect(evaluate('=COUNTIF(A1:A3,">15")', cells)).toBe(2);
    expect(evaluate('=SUMIF(A1:A3,">15")', cells)).toBe(50);
    expect(evaluate('=COUNTIF(A1:A5,"text")', cells)).toBe(1);
  });

  it('supports wildcards in criteria', () => {
    expect(evaluate('=COUNTIF(A1:A3,"app*")', { A1: 'apple', A2: 'apricot', A3: 'banana' })).toBe(1);
  });
});

describe('lookup functions', () => {
  // A 3x2 grid: A1:B3
  const grid = { A1: 'Rahul', B1: 88, A2: 'Priya', B2: 94, A3: 'Aman', B3: 76 };

  it('performs an exact VLOOKUP', () => {
    expect(evaluate('=VLOOKUP("Priya",A1:B3,2,FALSE)', grid)).toBe(94);
    expect(evaluate('=VLOOKUP("Aman",A1:B3,2,FALSE)', grid)).toBe(76);
  });

  it('returns #N/A when an exact VLOOKUP misses', () => {
    expect(String(evaluate('=VLOOKUP("Karan",A1:B3,2,FALSE)', grid))).toBe('#N/A');
  });

  it('rejects an out-of-range VLOOKUP column', () => {
    expect(String(evaluate('=VLOOKUP("Priya",A1:B3,5,FALSE)', grid))).toBe('#REF!');
  });

  it('indexes into a 2D range by row and column', () => {
    expect(evaluate('=INDEX(A1:B3,2,1)', grid)).toBe('Priya');
    expect(evaluate('=INDEX(A1:B3,3,2)', grid)).toBe(76);
    expect(String(evaluate('=INDEX(A1:B3,9,1)', grid))).toBe('#REF!');
  });

  it('indexes a single column linearly', () => {
    expect(evaluate('=INDEX(A1:A3,2)', grid)).toBe('Priya');
  });

  it('finds a position with MATCH', () => {
    expect(evaluate('=MATCH("Aman",A1:A3)', grid)).toBe(3);
    expect(String(evaluate('=MATCH("Nobody",A1:A3)', grid))).toBe('#N/A');
  });

  it('reports range dimensions', () => {
    expect(evaluate('=ROWS(A1:B3)', grid)).toBe(3);
    expect(evaluate('=COLUMNS(A1:B3)', grid)).toBe(2);
  });

  it('combines INDEX and MATCH', () => {
    expect(evaluate('=INDEX(B1:B3,MATCH("Priya",A1:A3))', grid)).toBe(94);
  });
});

describe('error handling', () => {
  it('reports an unknown function as #NAME?', () => {
    expect(String(evaluate('=NOSUCHFUNCTION(1)'))).toBe('#NAME?');
  });

  it('reports malformed input as #VALUE! rather than throwing', () => {
    expect(String(evaluate('=1+'))).toBe('#VALUE!');
    expect(String(evaluate('=(1+2'))).toBe('#VALUE!');
    expect(String(evaluate('=SUM(1,'))).toBe('#VALUE!');
    expect(String(evaluate('="unterminated'))).toBe('#VALUE!');
  });

  it('reports non-numeric direct arguments as #VALUE!', () => {
    expect(String(evaluate('=ABS("abc")'))).toBe('#VALUE!');
  });

  it('reports SQRT of a negative number as #NUM!', () => {
    expect(String(evaluate('=SQRT(-1)'))).toBe('#NUM!');
  });

  it('never throws for arbitrary junk input', () => {
    for (const input of ['=', '==', '=@#$', '=)(', '=A1:', '=1..2', '=,,,']) {
      expect(() => evaluate(input)).not.toThrow();
    }
  });
});

describe('coercion', () => {
  it('coerces values to numbers the way a spreadsheet does', () => {
    expect(toNumber(5)).toBe(5);
    expect(toNumber('5')).toBe(5);
    expect(toNumber('1,234')).toBe(1234);
    expect(toNumber(true)).toBe(1);
    expect(toNumber(false)).toBe(0);
    expect(toNumber(null)).toBe(0);
    expect(toNumber('')).toBe(0);
    expect(isError(toNumber('abc'))).toBe(true);
    expect(isError(toNumber('12abc'))).toBe(true);
  });

  it('renders values as text', () => {
    expect(toText(5)).toBe('5');
    expect(toText(2.5)).toBe('2.5');
    expect(toText(true)).toBe('TRUE');
    expect(toText(null)).toBe('');
    expect(toText('x')).toBe('x');
  });
});

describe('dependency extraction', () => {
  it('lists every cell a formula reads', () => {
    const dependencies = extractDependencies(parseFormula('=A1+B2*SUM(C1:C3)'));
    expect([...dependencies].sort()).toEqual(['A1', 'B2', 'C1', 'C2', 'C3']);
  });

  it('returns nothing for a constant formula', () => {
    expect(extractDependencies(parseFormula('=1+2')).size).toBe(0);
  });

  it('walks nested function calls', () => {
    const dependencies = extractDependencies(parseFormula('=IF(A1>0,SUM(B1:B2),C1)'));
    expect([...dependencies].sort()).toEqual(['A1', 'B1', 'B2', 'C1']);
  });
});

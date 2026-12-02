import { canMoveTo } from './campaigns';
import { csvCell, LeadFileError, parseCsv, rowsFromTable } from './lead-file';
import { normalizeMobile } from './phone';

describe('normalizeMobile', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['+14155552671', '+14155552671'],
    ['+44 20 7946 0958', '+442079460958'],
  ])('accepts %s', (raw, want) => expect(normalizeMobile(raw)).toBe(want));

  it.each(['', 'abc', '12345', '5876543210', '+91 12345 67890', '+0123456789', '98765432101', '9876543210x', '+1234567'])('rejects %s', (raw) => expect(normalizeMobile(raw)).toBeNull());
});

describe('campaign status moves', () => {
  it('allows only the documented moves', () => {
    expect(canMoveTo('draft', 'active')).toBe(true);
    expect(canMoveTo('active', 'paused')).toBe(true);
    expect(canMoveTo('paused', 'active')).toBe(true);
    expect(canMoveTo('paused', 'stopped')).toBe(true);
    expect(canMoveTo('draft', 'paused')).toBe(false);
    expect(canMoveTo('stopped', 'active')).toBe(false);
  });
});

describe('lead files', () => {
  it('reads quoted CSV with different separators and a BOM', () => {
    expect(parseCsv('﻿Name,Phone\r\n"Rao, A",9876543210\r\n"Say ""hi""",9123456780\r\n')).toEqual([['Name', 'Phone'], ['Rao, A', '9876543210'], ['Say "hi"', '9123456780']]);
    expect(parseCsv('Name;Phone\nA;1')).toEqual([['Name', 'Phone'], ['A', '1']]);
    expect(parseCsv('Name\tPhone\nA\t1')).toEqual([['Name', 'Phone'], ['A', '1']]);
  });

  it('maps heading names and keeps sheet row numbers', () => {
    const rows = rowsFromTable([['Customer Name', 'Mobile Number', 'Notes'], ['Asha', '9876543210', 'hot'], ['', '', ''], ['Ben', '9123456780', '']]);
    expect(rows).toEqual([{ row: 2, name: 'Asha', phone: '9876543210', remarks: 'hot' }, { row: 4, name: 'Ben', phone: '9123456780', remarks: '' }]);
  });

  it('refuses a file without Name and Phone headings or without rows', () => {
    expect(() => rowsFromTable([['Name', 'Email'], ['A', 'a@b.c']])).toThrow(LeadFileError);
    expect(() => rowsFromTable([['Name', 'Phone']])).toThrow(LeadFileError);
  });

  it('stops spreadsheet formulas from running in an exported CSV', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(null)).toBe('');
  });
});

import { checkUpload, cleanContext, matchOption, safeFileName, WANTS_AGENT } from './chat-extras';

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(20)]);

describe('chat files', () => {
  it('keeps a plain name and drops folders and odd characters', () => {
    expect(safeFileName('C:\\Users\\me\\bill.pdf')).toBe('bill.pdf');
    expect(safeFileName('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(safeFileName('a"b<c>.png')).toBe('abc.png');
    expect(safeFileName('.hidden.txt')).toBe('hidden.txt');
    expect(safeFileName('x'.repeat(300) + '.pdf').length).toBe(120);
    expect(safeFileName('x'.repeat(300) + '.pdf').endsWith('.pdf')).toBe(true);
  });
  it('takes a picture that is one and refuses one that is not', () => {
    expect(checkUpload('photo.PNG', png).name).toBe('photo.PNG');
    expect(() => checkUpload('photo.png', Buffer.from('<script>alert(1)</script>'))).toThrow('not what its name says');
    expect(() => checkUpload('run.exe', Buffer.from('MZ....'))).toThrow('cannot be sent');
    expect(() => checkUpload('page.html', Buffer.from('<html>'))).toThrow('cannot be sent');
    expect(() => checkUpload('noext', Buffer.from('hello'))).toThrow('cannot be sent');
  });
  it('refuses nothing, too much, and binary text', () => {
    expect(() => checkUpload('a.txt', Buffer.alloc(0))).toThrow('Choose a file');
    expect(() => checkUpload('a.txt', undefined)).toThrow('Choose a file');
    expect(() => checkUpload('a.txt', Buffer.alloc(1_500_001, 65))).toThrow('too big');
    expect(() => checkUpload('a.txt', Buffer.from([65, 0, 66]))).toThrow('not what its name says');
    expect(checkUpload('notes.txt', Buffer.from('plain words')).name).toBe('notes.txt');
  });
});

describe('chat bot matching', () => {
  const options = [{ label: 'Opening hours' }, { label: 'Track my order' }, { label: 'Refund policy' }];
  it('finds the same name, then the most shared words, else nothing', () => {
    expect(matchOption('opening hours', options)?.label).toBe('Opening hours');
    expect(matchOption('where is my order today', options)?.label).toBe('Track my order');
    expect(matchOption('what is your refund', options)?.label).toBe('Refund policy');
    expect(matchOption('hello there', options)).toBeNull();
    expect(matchOption('my', options)).toBeNull(); // words of one or two letters carry no meaning
  });
  it('knows when a person is asked for', () => {
    for (const t of ['agent', 'Human', 'talk to an agent', 'talk to person.', ' operator ']) expect(WANTS_AGENT.test(t)).toBe(true);
    for (const t of ['agent smith', 'I need an agent to fix my order']) expect(WANTS_AGENT.test(t)).toBe(false);
  });
});

describe('website context', () => {
  it('keeps a few short plain values', () => {
    expect(cleanContext({ plan: 'gold', 'bad key': 'x', n: 5, id: ' 42\n' })).toEqual({ plan: 'gold', id: '42' });
    expect(cleanContext({})).toBeNull();
    expect(cleanContext('text')).toBeNull();
    expect(cleanContext([1, 2])).toBeNull();
    expect(Object.keys(cleanContext(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 'v'])))!).length).toBe(10);
    expect(cleanContext({ a: 'x'.repeat(500) })!.a.length).toBe(100);
  });
});

import { checkFile, orderFiles, parseArgs, parsePhotoName } from './photos.mjs'

const colours = ['Burgundy', 'Ivory', 'Dark Walnut', 'Walnut']

describe('parsePhotoName', () => {
  it('matches a colour and number, ignoring case and separators', () => {
    expect(parsePhotoName('Burgundy-1.JPG', colours)).toMatchObject({ colour: 'Burgundy', order: 1 })
    expect(parsePhotoName('ivory_2.png', colours)).toMatchObject({ colour: 'Ivory', order: 2 })
    expect(parsePhotoName('dark walnut 3.webp', colours)).toMatchObject({ colour: 'Dark Walnut', order: 3 })
  })
  it('does not confuse "dark walnut" with "walnut"', () => {
    expect(parsePhotoName('dark-walnut-1.jpg', colours).colour).toBe('Dark Walnut')
    expect(parsePhotoName('walnut-1.jpg', colours).colour).toBe('Walnut')
  })
  it('treats all / main / bare numbers as every-colour', () => {
    for (const n of ['all-1.jpg', 'main.jpg', '2.png', 'photo-4.jpg']) expect(parsePhotoName(n, colours).colour).toBeNull()
    expect(parsePhotoName('2.png', colours).order).toBe(2)
  })
  it('flags names that match no colour and falls back to all colours', () => {
    const r = parsePhotoName('purple-1.jpg', colours)
    expect(r.colour).toBeNull(); expect(r.unmatched).toBe('purple')
  })
})

describe('checkFile', () => {
  it('accepts normal photos', () => expect(checkFile('a.jpg', 1000)).toBeNull())
  it('rejects wrong types, empty and oversized files', () => {
    expect(checkFile('a.gif', 1000)).toMatch(/unsupported/)
    expect(checkFile('a.svg', 1000)).toMatch(/unsupported/)
    expect(checkFile('a.jpg', 0)).toMatch(/empty/)
    expect(checkFile('a.png', 6 * 1024 * 1024)).toMatch(/5 MB/)
  })
})

describe('orderFiles / parseArgs', () => {
  it('orders numbered files first by number', () => {
    const out = orderFiles([{ file: 'b.jpg', order: null }, { file: 'x.jpg', order: 2 }, { file: 'y.jpg', order: 1 }])
    expect(out.map((f) => f.file)).toEqual(['y.jpg', 'x.jpg', 'b.jpg'])
  })
  it('parses flags and rejects unknown ones', () => {
    expect(parseArgs(['--dry-run', '--replace-sample', '--dir', 'pics'])).toEqual({ dir: 'pics', dryRun: true, replaceSample: true })
    expect(() => parseArgs(['--nope'])).toThrow(/Unknown option/)
  })
})

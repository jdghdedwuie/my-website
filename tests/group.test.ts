import { describe, expect, it } from 'vitest';
import { byQuietest, mentioned, nameStems, pickSpeaker, roundOrder, type GMsg } from '@/core/group';

const chars = [
  { id: 'a', name: 'Алия Рэйн' },
  { id: 'k', name: 'Кай' },
  { id: 'm', name: 'Мара' },
];
const u = (content: string): GMsg => ({ role: 'user', content });
const s = (characterId: string, content = '...'): GMsg => ({ role: 'assistant', content, characterId });

describe('очерёдность в групповом RP', () => {
  it('находит имена в падежах и не путает с чужими словами', () => {
    expect(nameStems('Алия Рэйн').length).toBe(2);
    expect(mentioned('Я подошёл к Алие и спросил Мару', chars).map((c) => c.id)).toEqual(['a', 'm']);
    expect(mentioned('Каймак и чай', chars).map((c) => c.id)).toEqual([]); // «Кай» — только слово целиком (3 буквы, без урезания)
  });

  it('названный персонаж отвечает первым', () => {
    expect(pickSpeaker(chars, [u('Мара, что думаешь?')])).toBe('m');
    expect(pickSpeaker(chars, [s('a'), u('Кай, твой ход')])).toBe('k');
  });

  it('без имени отвечает тот, кто молчал дольше всех', () => {
    expect(pickSpeaker(chars, [u('Привет всем')])).toBe('a'); // никто не говорил — первый в чате
    expect(pickSpeaker(chars, [s('a'), s('k'), u('И что дальше?')])).toBe('m');
    expect(pickSpeaker(chars, [s('a'), s('k'), s('m'), u('Ну?')])).toBe('a');
  });

  it('персонаж не отвечает сам себе, даже назвав своё имя', () => {
    expect(pickSpeaker(chars, [s('k', 'Меня зовут Кай.')])).not.toBe('k');
    // а если он назвал другого — отвечает названный
    expect(pickSpeaker(chars, [s('k', 'Мара, ты слышала?')])).toBe('m');
  });

  it('один персонаж и пустой список', () => {
    expect(pickSpeaker([chars[0]!], [u('?')])).toBe('a');
    expect(pickSpeaker([], [u('?')])).toBe(undefined);
  });

  it('круг: названные первыми, остальные от самого молчаливого', () => {
    expect(roundOrder(chars, [s('a'), u('Мара, начни')])).toEqual(['m', 'k', 'a']);
    expect(roundOrder(chars, [u('Всем привет')])).toEqual(['a', 'k', 'm']);
    expect(byQuietest(chars, [s('a'), s('m')]).map((c) => c.id)).toEqual(['k', 'a', 'm']);
  });
});

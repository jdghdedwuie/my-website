/** Идёт ли сейчас генерация ответа (служебные запросы вроде памяти ждут её окончания). */
let active = false;
export const setGenActive = (v: boolean) => {
  active = v;
};
export const isGenActive = () => active;

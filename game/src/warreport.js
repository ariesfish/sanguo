// Battle report presentation, after resolveWar has placed every officer.
import { cityName, officerCity, isRuler, DEAD, RONIN } from './core/game.js';
import { t } from './core/i18n.js';

export function warFate(g, war, res, id) {
  const o = g.officers[id];
  if (res.dead.includes(id)) return [t('warreport.killed'), 'bad', true];
  // checkFactions runs after the report (and may ask the player to choose an heir).
  // Its ronin ruler is already doomed: show that outcome without advancing events or mutating the game. One the AI
  // settlement sent 下野 alive (res.adrift, warcore resolveWar) is reported as 下野 like his officers.
  if (o.status === DEAD || (o.status === RONIN && isRuler(g, id) && !res.adrift?.includes(id))) return [t('warreport.cornered'), 'bad', true];
  if (o.status === RONIN) return [t('warreport.ronin', { city: cityName(o.loc) }), 'bad'];
  const city = officerCity(g, id), captured = res.captured.byAtt.includes(id) || res.captured.byDef.includes(id);
  if (captured) return [city ? t('warreport.captured_in', { city: cityName(city.id) }) : t('warreport.captured'), 'bad'];
  if (city && (city.id !== war.city || res.retreated.some((x) => x.id === id))) {
    const retreat = res.survivors[res.loser].includes(id) || res.retreated.some((x) => x.id === id);
    return [t(retreat ? 'warreport.retreated_to' : 'warreport.went_to', { city: cityName(city.id) }), ''];
  }
  return [t('warreport.survived'), 'good'];
}

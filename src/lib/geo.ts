import proj4 from 'proj4';

/** Definição de cada sistema oferecido no cadastro do projeto. SAD 69 usa os parâmetros oficiais do IBGE para SIRGAS 2000. */
function definition(epsg: number) {
  const utm = (zone: number, rest: string) => `+proj=utm +zone=${zone} +south ${rest} +units=m +no_defs`;
  if (epsg >= 31978 && epsg <= 31985) return utm(epsg - 31960, '+ellps=GRS80 +towgs84=0,0,0');
  if (epsg >= 29191 && epsg <= 29195) return utm(epsg - 29170, '+ellps=aust_SA +towgs84=-67.35,3.88,-38.22');
  if (epsg >= 32721 && epsg <= 32725) return utm(epsg - 32700, '+datum=WGS84');
  return null;
}
/** Conversor UTM para [latitude, longitude]. Devolve null sem sistema de referência confirmado. */
export function converter(epsg: number | null): ((x: number, y: number) => [number, number]) | null {
  const def = epsg && definition(epsg);
  if (!def) return null;
  const p = proj4(def, 'WGS84');
  return (x, y) => { const [lon, lat] = p.forward([x, y]); return [lat, lon]; };
}

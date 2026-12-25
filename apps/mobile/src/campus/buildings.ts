import { parseBuildings, type Building } from '@busward/campus/buildings';
import file from '../../../../data/campus/buildings.json';

// Western's teaching buildings, bundled with the app from data/campus/buildings.json, for the
// timetable import and the building picker. A changed list needs an app update until the app
// reads it from GET /v1/campus/:id (§7.2).

/** The bundled building list, parsed and checked once. */
export const buildings: readonly Building[] = parseBuildings(file);

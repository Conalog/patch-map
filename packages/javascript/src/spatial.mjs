import {projection} from './spatial-projection.mjs';
import {cellRect, physicalBounds, projectGeometry, visitCells} from './spatial-geometry.mjs';
import {exportStyles} from './spatial-appearance.mjs';
export {validateGeoreference} from './spatial-projection.mjs';

// Count the expanded output before constructing geometry. A sparse grid's
// unused extent never contributes to the output or to the traversal cost.
function checkExpansion(structure) {
  let count = 0, positions = 0, properties = 0;
  for (const row of structure) {
    if (row.kind === 'grid') {
      const cells = row.filledCells?.length ?? row.rows * row.columns - (row.emptyCells?.length ?? 0);
      count += cells;
      positions += cells * 5;
      properties += cells * (JSON.stringify(row.attributes ?? {}).length + (row.label?.length ?? 0));
    } else if (row.kind === 'entity' && row.geometry) {
      count++;
      const g = row.geometry;
      positions += g.points?.length ?? g.rings?.reduce((sum,points) => sum + points.length,0) ?? (g.kind === 'point' ? 1 : 5);
    }
    if (count > 0xffffffff || !Number.isSafeInteger(positions) || !Number.isSafeInteger(properties)) {
      throw new RangeError('GEOJSON_EXPANSION_OVERFLOW');
    }
  }
}

// Most grids repeat flat primitive attributes. Clone nested JSON only when
// needed, while keeping every Feature independently editable.
function propertiesFor(row) {
  const {attributes, label} = row;
  const flat = attributes && Object.values(attributes).every(v => v == null || typeof v !== 'object');
  return output => {
    if (label !== undefined) output.label = label;
    if (attributes !== undefined) output.attributes = flat ? {...attributes} : structuredClone(attributes);
    return output;
  };
}

function exportFeatures({structure, appearance, georeference}, {includeAppearance = false} = {}) {
  const {direct} = projection(georeference);
  checkExpansion(structure);
  const styles = includeAppearance && exportStyles(appearance);
  const features = [];
  function append(propertiesForFeature, id, shape, cell) {
    try {
      const geometry = projectGeometry(shape,direct);
      const properties = propertiesForFeature(cell ?? {});
      const binding = styles && styles.get(id,cell);
      if (binding) properties.appearance = binding;
      features.push({type:'Feature',id,geometry,properties});
    } catch (cause) {
      throw new RangeError(cause.message + ':' + id, {cause});
    }
  }
  for (const row of structure) {
    if (row.kind === 'entity' && row.geometry) append(propertiesFor(row),row.id,row.geometry);
    if (row.kind === 'grid') {
      const copy = propertiesFor(row);
      visitCells(row, (r,c) => {
        append(copy,row.id+'.'+r+'.'+c,cellRect(row,r,c),{gridId:row.id,row:r,column:c});
      });
    }
  }
  return {type:'FeatureCollection', features, ...(styles && {appearance:styles.table()})};
}

// The owner chooses the source. Runtime visibility, transient edits and
// measured artwork do not participate in physical geometry.
export function createSpatial(getBlueprint, getRow, exportSource = getBlueprint) {
  return Object.freeze({
    getGeoreference() {
      const ref = getBlueprint().georeference;
      return ref == null ? null : structuredClone(ref);
    },
    getBounds(id) {
      if (getRow) return physicalBounds(id,getRow);
      const {structure} = getBlueprint();
      return physicalBounds(id, key => structure.find(row => row.id === key));
    },
    toLngLat({x,y}) {
      return projection(getBlueprint().georeference).direct(x,y);
    },
    fromLngLat(position) {
      return projection(getBlueprint().georeference).inverse(position);
    },
    toGeoJSON(options) {
      return exportFeatures(exportSource(options), options);
    },
  });
}

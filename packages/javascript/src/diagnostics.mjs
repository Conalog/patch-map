import {mountViewer} from './three-viewer.mjs';

// Benchmarks opt into frame instrumentation, canvas readback and core inspection.
export function createDiagnosticViewer(host, options = {}) {
  const {capture, onFrame, initialCamera, imageAtlas, depthOcclusion, ...viewerOptions} = options;
  return mountViewer(host, viewerOptions, {capture, onFrame, initialCamera, imageAtlas, depthOcclusion});
}

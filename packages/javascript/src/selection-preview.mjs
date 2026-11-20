// Transient CSS-pixel feedback; the scene and its GPU batches remain untouched.
export function createSelectionPreview(canvas, bounds, mode, radius) {
  const overlay = canvas.ownerDocument.createElement('canvas');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646';
  const context = overlay.getContext('2d');
  let width, height;
  function setBounds(rect) {
    overlay.style.left = rect.left + 'px';
    overlay.style.top = rect.top + 'px';
    if (width === rect.width && height === rect.height) return;
    width = rect.width; height = rect.height;
    overlay.style.width = width + 'px';
    overlay.style.height = height + 'px';
    overlay.width = Math.ceil(width);
    overlay.height = Math.ceil(height);
    context.setTransform(overlay.width / width, 0, 0, overlay.height / height, 0, 0);
    context.strokeStyle = '#1464be';
    context.lineJoin = context.lineCap = 'round';
    if (mode === 'box') {
      context.fillStyle = 'rgba(20,100,190,.12)';
      context.setLineDash([4, 3]);
    } else {
      context.globalAlpha = .55;
      context.lineWidth = Math.max(2, radius * 2);
    }
  }
  setBounds(bounds);
  canvas.ownerDocument.body.appendChild(overlay);
  return {
    setBounds,
    draw(a, b) {
      if (mode === 'box') {
        context.clearRect(0, 0, overlay.width, overlay.height);
        context.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
        context.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      } else {
        context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
      }
    },
    dispose() { overlay.remove(); },
  };
}

import type {TextElement, Viewer} from '@conalog/patch-map';

declare const viewer: Viewer;

// @ts-expect-error The v1 transparency field is alpha.
const oldText: TextElement = {id: 'label', kind: 'text', opacity: .5};

// @ts-expect-error Input values are scalar or null.
viewer.objects.update('label', {inputs: {fade: []}});

// @ts-expect-error Unknown event names are rejected.
viewer.on('ready', () => {});

// @ts-expect-error Clicks may occur on empty space.
viewer.on('click', ({objectId}) => objectId.toUpperCase());

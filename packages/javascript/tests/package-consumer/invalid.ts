import type {ImageElement, RectangleElement, TextElement, Viewer, PatchMapData} from '@conalog/patch-map';
import {createEditor, createViewer} from '@conalog/patch-map';

declare const viewer: Viewer;
declare const host: HTMLElement;
declare const document: PatchMapData;

// @ts-expect-error Runtime element changes use an operation object.
viewer.objects.update('p', {elements: [{id: 'label', text: 'old shape'}]});
// @ts-expect-error An added image requires its source asset.
viewer.objects.update('p', {elements: {add: [{id: 'icon', kind: 'image'}]}});
// @ts-expect-error Removal takes local IDs.
viewer.objects.update('p', {elements: {remove: [{id: 'label'}]}});
// @ts-expect-error A move takes either before or after.
viewer.objects.update('p', {elements: {move: [{id: 'label', before: 'body', after: 'body'}]}});
// @ts-expect-error A move requires an anchor.
viewer.objects.update('p', {elements: {move: [{id: 'label'}]}});

// @ts-expect-error Viewer storage fields are supplied at the top level.
createViewer(host, {document});

// @ts-expect-error The editor mounts into a host and takes the document separately.
createEditor(document);
// @ts-expect-error The viewer takes a document.
createViewer(host, {editor: createEditor(host, document)});
// @ts-expect-error The viewer exposes runtime state through its query APIs.
viewer.snapshot();
const editor = createEditor(host, document);
editor.objects.update('p', {layout: {x: 12}});
// @ts-expect-error Replacing the whole drawing is not an edit.
editor.replace(document);
// @ts-expect-error Animation policy is a runtime patch option.
editor.objects.update('p', {animate: false});
// @ts-expect-error History cannot be disabled per transaction.
editor.transaction([], {history: false});
// @ts-expect-error SDK history cannot be disabled at creation.
createEditor(host, document, {history: false});
// @ts-expect-error External replay handles are no longer public.
editor.replay([], 'undo');
// @ts-expect-error Commands must be nonempty.
editor.transaction({commands: []});
// @ts-expect-error A command needs both directions.
editor.transaction({commands: [{execute() {}}]});
let mode = 'view';
// @ts-expect-error Assignment expressions return a value.
editor.transaction({commands: [{execute: () => mode = 'edit', undo() {}}]});
// @ts-expect-error Undo must also return undefined.
editor.transaction({commands: [{execute() {}, undo: () => mode = 'view'}]});
// @ts-expect-error Asynchronous commands cannot be compensated synchronously.
editor.transaction({commands: [{async execute() {}, undo() {}}]});
// @ts-expect-error The object form requires commands.
editor.transaction({edits: []});
// @ts-expect-error Commands cannot be passed as array options.
editor.transaction([], {commands: [{execute() {}, undo() {}}]});
// @ts-expect-error Group IDs are strings.
editor.transaction([], {historyId: 12});
// @ts-expect-error Pointer selection history returns a boolean or string.
createEditor(host, document, {pointerSelectionHistory: () => 12});
// @ts-expect-error Change events no longer expose replay handles.
editor.onChange(change => change.handle);
// @ts-expect-error Layer entries are keyed by ref.
editor.transaction([{type: 'insert', at: 'layer', key: 'p', value: {kind: 'entity', id: 'p', geometry: null}}]);

// @ts-expect-error The viewer uses a fixed height animation duration.
createViewer(host, {...document, animationMs: 100});


// @ts-expect-error The v1 transparency field is alpha.
const oldText: TextElement = {id: 'label', kind: 'text', opacity: .5};

// @ts-expect-error Input values are scalar or null.
viewer.objects.update('label', {inputs: {fade: []}});

// @ts-expect-error Unknown event names are rejected.
viewer.on('ready', () => {});

// @ts-expect-error Clicks may occur on empty space.
viewer.on('click', ({objectId}) => objectId.toUpperCase());

// @ts-expect-error Font fitting requires numeric minimum and maximum sizes.
viewer.objects.update('p', {elements:{update: [{id:'label',font:{size:'contain'}}]}});
// @ts-expect-error Font weights use the five supported numeric values.
viewer.objects.update('p', {elements:{update: [{id:'label',font:{weight:450}}]}});

// @ts-expect-error Text wrapping supports explicit lines and word breaks.
const charWrapped: TextElement = {id: 'label', kind: 'text', wrap: 'char'};
// @ts-expect-error Runtime updates use the same text wrapping values.
viewer.objects.update('p', {elements:{update: [{id:'label',wrap:'char'}]}});

// @ts-expect-error Definitions are string references, never inline wrappers.
const wrapped: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{ref:'p',definition:{elements:[]}}]}}};
// @ts-expect-error Shared references and inline elements are mutually exclusive.
const mixed: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{ref:'p',definition:'d',elements:[]}]}}};
// @ts-expect-error Inline elements cannot carry another partial override.
const redundant: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{ref:'p',elements:[],overrides:{elements:[]}}]}}};
// @ts-expect-error A decoration always declares its local element IDs.
const implicit: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{id:'title',placement:{x:0,y:0},kind:'text',text:'A'}]}}};

// @ts-expect-error Image tint accepts an opaque color, a palette reference, or an RGB integer.
const tintedImage: ImageElement = {id: 'icon', kind: 'image', asset: '/images/warning.svg', tint: true};
// @ts-expect-error Rectangles set their final color through fill.
const tintedRectangle: RectangleElement = {id: 'bar', kind: 'rect', tint: '#336699'};

// @ts-expect-error Height fractions belong to rectangles.
const croppedImage: ImageElement = {id: 'icon', kind: 'image', asset: '/images/warning.svg', heightFraction: .5};
// @ts-expect-error Height fractions belong to rectangles.
const croppedText: TextElement = {id: 'label', kind: 'text', heightFraction: .5};
// @ts-expect-error Only rectangles have authored height animation policies.
const animatedImage: ImageElement = {id: 'icon', kind: 'image', asset: '/images/warning.svg', animate: true};

// @ts-expect-error Standalone object placement belongs to structure, including text.
const misplaced: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{id:'title',placement:{x:0,y:0},elements:[{id:'label',kind:'text'}]}]}}};

// @ts-expect-error Independent line geometry belongs to structure.
const misplacedPolyline: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{id:'guide',kind:'polyline',points:[[0,0],[10,10]]}]}}};

// @ts-expect-error Structural labels are optional strings.
const invalidLabel: PatchMapData = {structure:[{id:'p',kind:'entity',geometry:null,label:42}],appearance:{layoutView:{scene:[]}}};

// @ts-expect-error Overrides change values; definition kinds are immutable.
const objectKind: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{ref:'p',definition:'d',overrides:{kind:'object'}}]}}};
// @ts-expect-error Overrides cannot specify an element's kind, even the same kind.
const elementKind: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{ref:'p',definition:'d',overrides:{elements:[{id:'body',kind:'rect'}]}}]}}};
// @ts-expect-error Line kinds are also immutable in overrides.
const lineKind: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{ref:'p',definition:'d',overrides:{kind:'line'}}]}}};

// @ts-expect-error Registration is editable only through the Editor.
viewer.spatial.setGeoreference(null);
// @ts-expect-error Registration includes the local up direction.
editor.spatial.setGeoreference({origin:[127,37]});
// @ts-expect-error Entity geometry uses a discriminated shape.
const noShape: PatchMapData = {structure:[{kind:'entity',id:'x',geometry:{x:0,y:1}}],appearance:{}};
// @ts-expect-error An annotation must be placed.
const detached: PatchMapData = {structure:[{kind:'annotation',id:'x',geometry:null}],appearance:{}};
// @ts-expect-error Annotation structure does not carry host attributes.
const tagged: PatchMapData = {structure:[{kind:'annotation',id:'x',geometry:{kind:'point',x:0,y:0},attributes:{}}],appearance:{}};
// @ts-expect-error A point has no physical width.
const widePoint: PatchMapData = {structure:[{kind:'entity',id:'x',geometry:{kind:'point',x:0,y:0,width:1}}],appearance:{}};
// @ts-expect-error A rectangle owns heightFraction directly.
const nested: RectangleElement = {kind:'rect',id:'r',frame:{heightFraction:0.5}};
// @ts-expect-error Runtime changes use the same field location.
viewer.objects.update('p', {elements:{update:[{id:'r',frame:{heightFraction:0.5}}]}});
// @ts-expect-error Layout patches use metres.
editor.objects.update('p', {layout:{width:'40px'}});
// @ts-expect-error Partial geometry is not a layout patch.
editor.objects.update('p', {geometry:{angle:90}});
// @ts-expect-error Do not allow obsolete placement edits.
viewer.objects.update('p', {placement:{x:2}});
// @ts-expect-error Transactional geometry edits use update and layout.
editor.transaction([{type:'move', id:'tile', x:2, y:3}]);
// @ts-expect-error Referenced artwork changes its box through overrides.
const mixedBox: PatchMapData = {structure:[],appearance:{layoutView:{scene:[{ref:'x',definition:'tile',box:{height:1}}]}}};

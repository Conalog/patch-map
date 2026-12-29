import assert from 'node:assert/strict';

// Uses the shared browser runner's backend and worktree identity check.
export async function verifyZoomRules(page) {
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:180px;z-index:10000';
    const doc = {structure: [
      {kind:'object',id:'label',placement:{x:0,y:0},bounds:{width:120,height:80}},
      {kind:'object',id:'box',placement:{x:140,y:0},bounds:{width:100,height:80}},
      {kind:'object',id:'end1',placement:{x:0,y:140},bounds:{width:2,height:2}},
      {kind:'object',id:'end2',placement:{x:240,y:140},bounds:{width:2,height:2}},
      {kind:'connection',id:'wire',links:[{source:'end1',target:'end2'}]},
    ], appearance:{definitions:{label:{elements:[{id:'text',kind:'text',text:'MMMM',fill:'#ff0000',font:{size:60}}]},
      box:{elements:[{id:'body',kind:'rect',fill:'#ff0000'}]}},layoutView:{scene:[
        {ref:'label',definition:'label'},{ref:'box',definition:'box'},
        {ref:'wire',kind:'line',width:12,color:'#00ff00'},
      ]}}};
    const viewer = createDiagnosticViewer(host,{...doc,backend:window.patchmapBackend,capture:true,pixelRatio:1,
      initialCamera:{pan:{x:10,y:10},zoom:.39}});
    const events=[]; viewer.on('click', e => events.push(e.objectId));
    await viewer.ready;
    const canvas=document.createElement('canvas'); canvas.width=320; canvas.height=180;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const wait=async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));};
    window.zoomRulesTest={viewer,host,events,wait,
      pixels(){ctx.drawImage(viewer.diagnostics.frameCanvas,0,0); const d=ctx.getImageData(0,0,320,180).data;
        let text=0; for(let y=10;y<42;y++) for(let x=10;x<58;x++) {const i=(y*320+x)*4;if(d[i]>180 && d[i+1]<120) text++;}
        const pixel=(x,y)=>Array.from(d.slice((y*320+x)*4,(y*320+x)*4+3));
        return {text,box:pixel(80,25),wire:pixel(55,66)};},
      close(){viewer.dispose();host.remove();delete window.zoomRulesTest;}};
  });
  const read=()=>page.evaluate(()=>zoomRulesTest.pixels());
  const change=rules=>page.evaluate(async rules=>{zoomRulesTest.viewer.setZoomRules(rules);await zoomRulesTest.wait();},rules);
  try {
    const legacy=await read();
    await page.evaluate(async()=>{zoomRulesTest.viewer.diagnostics.setCamera({pan:{x:10,y:10},zoom:.4,animation:false});await zoomRulesTest.wait();});
    assert.ok((await read()).text>0,'legacy text is visible at .4');
    await page.evaluate(async()=>{zoomRulesTest.viewer.diagnostics.setCamera({pan:{x:10,y:10},zoom:.39,animation:false});await zoomRulesTest.wait();});
    await change([]); const empty=await read();
    assert.equal(legacy.text,0,'omitted rules preserve the legacy text cutoff below .4');
    assert.ok(empty.text>0,`empty rules disable legacy cutoff: ${JSON.stringify(empty)}`);
    await change([{target:{kind:'text'},maxZoom:.5,set:{visible:false}},
      {target:{kind:'line'},maxZoom:.5,set:{visible:false}}]);
    const hidden=await read();
    assert.equal(hidden.text,0); assert.notDeepEqual(hidden.wire,[0,255,0]);
    await change([{target:{kind:'line'},maxZoom:.5,set:{alpha:0}}]);
    assert.notDeepEqual((await read()).wire,[0,255,0]);
    await change([{target:{kind:'rect',objectId:'box',elementId:'body'},set:{fill:'#0000ff'}}]);
    assert.deepEqual((await read()).box,[0,0,255]);
    await page.evaluate(async()=>{zoomRulesTest.viewer.objects.update('box',{elements:{update:[{id:'body',fill:'#ff0000'}]}});await zoomRulesTest.wait();});
    assert.deepEqual((await read()).box,[255,0,0],'equal-authored runtime update overrides rule');
    await page.evaluate(async()=>{zoomRulesTest.viewer.objects.update('box',{elements:{update:[{id:'body',fill:null}]}});await zoomRulesTest.wait();});
    assert.deepEqual((await read()).box,[0,0,255],'null clears runtime override');
    const atomic=await page.evaluate(async()=>{let error=false;try{zoomRulesTest.viewer.setZoomRules([{target:{kind:'rect'},set:{fill:'#00ff00'}},{target:{kind:'invalid'},set:{visible:false}}]);}catch{error=true;}await zoomRulesTest.wait();return error;});
    assert.equal(atomic,true,'invalid replacement must throw');
    assert.deepEqual((await read()).box,[0,0,255],'invalid replacement preserves previous rules');
    await change([]); assert.deepEqual((await read()).box,[255,0,0]);
    await page.evaluate(async()=>{
      const {createEditor}=await import('/src/three-viewer.mjs');
      const host=document.body.appendChild(document.createElement('div'));
      host.style.cssText='position:fixed;left:0;top:0;width:320px;height:180px;z-index:10001';
      const doc={structure:[
        {kind:'object',id:'box',placement:{x:50,y:35},bounds:{width:40,height:40}},
        {kind:'object',id:'text',placement:{x:180,y:35},bounds:{width:100,height:80}},
        {kind:'object',id:'end1',placement:{x:30,y:140},bounds:{width:2,height:2}},
        {kind:'object',id:'end2',placement:{x:250,y:140},bounds:{width:2,height:2}},
        {kind:'connection',id:'wire',links:[{source:'end1',target:'end2'}]},
      ],appearance:{layoutView:{scene:[{ref:'box',elements:[{id:'body',kind:'rect',fill:'#ff0000'}]},
        {ref:'text',elements:[{id:'label',kind:'text',text:'MMMM',font:{size:50},fill:'#000000'}]},
        {ref:'wire',kind:'line',width:8,color:'#00ff00'}]}}};
      const editor=createEditor(host,doc,{useAppearanceForHit: row => row.id === 'box' || row.id === 'text',backend:window.patchmapBackend,pixelRatio:1,
        camera:{initial:{center:[160,90],zoom:1,rotation:0}},transformControls:true});
      await editor.ready; editor.interaction.configure({pickConnections:true});
      window.zoomRulesEditor={editor,host,before:editor.export(),wait:()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))};
    });
    const editorRun=async action=>page.evaluate(async action=>{
      const {editor}=zoomRulesEditor;
      if(action==='hideLine') editor.setZoomRules([{target:{kind:'line'},set:{visible:false}}]);
      if(action==='alphaLine') editor.setZoomRules([{target:{kind:'line'},set:{alpha:0}}]);
      if(action==='clear') editor.setZoomRules([]);
      if(action==='hideBox') editor.setZoomRules([{target:{kind:'rect',objectId:'box'},set:{visible:false}}]);
      const beforeFrame=editor.interaction.getTargetAt({clientX:140,clientY:141});
      await new Promise(requestAnimationFrame);
      return beforeFrame;
    },action);
    const target=(x,y)=>page.evaluate(([clientX,clientY])=>zoomRulesEditor.editor.interaction.getTargetAt({clientX,clientY}),[x,y]);
    try {
      await page.evaluate(async()=>{zoomRulesEditor.editor.camera.setState({center:[160,90],zoom:.39,rotation:0},{animate:false});await zoomRulesEditor.wait();});
      assert.equal(await target(180,80),'text','legacy text below .4 remains pickable');
      await page.evaluate(async()=>{zoomRulesEditor.editor.setZoomRules([{target:{kind:'text'},set:{visible:false}}]);await zoomRulesEditor.wait();});
      assert.equal(await target(180,80),null,'explicit hidden text is not pickable');
      await editorRun('clear');
      await page.evaluate(async()=>{zoomRulesEditor.editor.camera.setState({center:[160,90],zoom:1,rotation:0},{animate:false});await zoomRulesEditor.wait();});
      assert.equal(await target(140,141),'wire');
      assert.equal(await editorRun('hideLine'),'wire','pending rules preserve the last published hit');
      assert.equal(await target(140,141),null,'hidden connection is not picked after the first submission');
      await editorRun('alphaLine'); assert.equal(await target(140,141),'wire','alpha zero connection remains pickable');
      assert.deepEqual(await page.evaluate(()=>zoomRulesEditor.editor.export()),await page.evaluate(()=>zoomRulesEditor.before),
        'rule replacement does not change editor export');
      await editorRun('hideBox');
      for (const drag of ['box','paint']) {
        await page.evaluate(drag=>{zoomRulesEditor.editor.selection.clear();zoomRulesEditor.editor.interaction.configure({drag,operation:'replace',paintRadius:4});},drag);
        await page.mouse.move(45,drag==='box'?30:55); await page.mouse.down();
        await page.mouse.move(95,drag==='box'?80:55,{steps:5}); await page.mouse.up();
        assert.deepEqual(await page.evaluate(()=>zoomRulesEditor.editor.selection.get()),[],`${drag} excludes rule-hidden decoration`);
      }
      await editorRun('clear');
      await page.evaluate(()=>zoomRulesEditor.editor.interaction.configure({drag:'box',operation:'replace'}));
      await page.mouse.move(45,30); await page.mouse.down(); await page.mouse.move(95,80,{steps:5}); await page.mouse.up();
      assert.deepEqual(await page.evaluate(()=>zoomRulesEditor.editor.selection.get()),['box'],'box selects the restored decoration');
      await page.evaluate(()=>{zoomRulesEditor.editor.interaction.configure({drag:'pan',operation:'replace'});zoomRulesEditor.editor.selection.set(['box']);});
      await page.mouse.move(70,55); await page.mouse.down(); await page.mouse.move(120,55,{steps:4});
      await page.evaluate(()=>zoomRulesEditor.wait());
      assert.equal(await target(120,55),'box','drag preview moved the selected object');
      await editorRun('hideBox');
      await page.mouse.up();
      const editorResult=await page.evaluate(()=>({before:zoomRulesEditor.before,after:zoomRulesEditor.editor.export(),undo:zoomRulesEditor.editor.undo()}));
      assert.deepEqual(editorResult.after,editorResult.before,'rules and cancelled drag leave editor export unchanged');
      assert.equal(editorResult.undo,false,'cancelled drag creates no undo entry');
    } finally {await page.evaluate(()=>{zoomRulesEditor.editor.dispose();zoomRulesEditor.host.remove();delete window.zoomRulesEditor;});}
    return {legacy,empty,hidden};
  } finally {await page.evaluate(()=>zoomRulesTest.close());}
}

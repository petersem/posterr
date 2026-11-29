'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {injectController}=require('../posterr/controller');
const {controllerMarkup}=require('../posterr/controller-client');
const {createCard}=require('../posterr/renderer');
test('PS5 controls form an independent accordion panel between On Demand and Sonarr',()=>{
 const general='<div id="general"><form>GENERAL SETTINGS</form></div>';
 const ondemand='<div id="on-demand">ON-DEMAND</div>';
 const sonarr='<div class="panel panel-default">\n <div class="panel-heading" role="tab" id="headingSeven">SONARR</div></div>';
 const html=injectController('<div id="accordion">'+general+ondemand+sonarr+'</div>');
 assert.ok(html.includes(general+ondemand));
 assert.ok(html.indexOf('ON-DEMAND')<html.indexOf('id="posterr-ps5-panel"'));
 assert.ok(html.indexOf('id="posterr-ps5-panel"')<html.indexOf('id="headingSeven"'));
 assert.equal(html.split('id="posterr-ps5-controls"').length-1,1);
 assert.ok(html.includes(controllerMarkup()));
 assert.ok(html.includes('</div></div></div><hr>'+sonarr));
 assert.ok(html.includes('data-parent="#accordion" href="#collapsePS5"'));
 assert.ok(html.includes('aria-labelledby="headingPS5"'));
});
test('PS5-only title is nonvisual and footer is top aligned',()=>{
 const html=createCard({id:'TEST',title:'Preserved accessible game name',platform:'PS5',art:'test.png'}).rendered;
 assert.match(html,/<h1 class="ps5-title" hidden>Preserved accessible game name<\/h1>/);
 assert.match(html,/\.posterr-ps5-card \.ps5-title\{display:none!important\}/);
 assert.match(html,/\.posterr-ps5-card \.ps5-footer\{[^}]*justify-content:flex-start/);
});

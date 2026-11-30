import { test } from "node:test";
import assert from "node:assert/strict";
import { cityBox, leadUrl, osmCandidates, overpassQuery, pageContacts, platformOf, WEB_ROLE } from "./extract.ts";
import { cleanPreferences } from "../jobs/preferences.ts";

test("lead websites become one home page, and big platforms are never leads", () => {
  assert.equal(leadUrl("www.acme.ng/about"), "https://www.acme.ng/");
  assert.equal(leadUrl("http://Shop.Example.com"), "https://shop.example.com/");
  assert.equal(leadUrl("facebook.com/acme"), null);
  assert.equal(leadUrl("192.168.0.1"), null);
  assert.equal(leadUrl(""), null);
});

test("businesses from the map keep their name, kind, phone and email, once per site", () => {
  const out = osmCandidates(
    {
      elements: [
        { tags: { name: "Transcorp Hilton", tourism: "hotel", website: "https://www.hilton.com/abuja", phone: "+234 9 461 3000;+234 80" } },
        { tags: { name: "Hilton Bar", amenity: "bar", website: "hilton.com" } },
        { tags: { name: "No Site Clinic", amenity: "clinic" } },
        { tags: { name: "Bright School", amenity: "school", "contact:website": "brightschool.ng", email: "info@brightschool.ng" } },
      ],
    },
    "Abuja",
  );
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { company: "Transcorp Hilton", url: "https://www.hilton.com/", source: "local", kind: "hotel", phone: "+234 9 461 3000", email: null, note: "A hotel in Abuja" });
  assert.equal(out[1].email, "info@brightschool.ng");
  assert.match(overpassQuery([8.9043, 7.3293, 9.2243, 7.6493]), /\(8\.9043,7\.3293,9\.2243,7\.6493\)/);
});

test("the home page's own email and phone are picked, info@ over a person, never images or noreply", () => {
  const html = `<a href="mailto:noreply@acme.ng">x</a> <a href="mailto:info@acme.ng">Email</a> jane@acme.ng logo@2x.png <a href="tel:+234 803 000 0000">Call</a> other@gmail.com`;
  assert.deepEqual(pageContacts(html, "https://www.acme.ng/"), { email: "info@acme.ng", phone: "+2348030000000" });
  assert.deepEqual(pageContacts("<p>nothing</p>", "https://acme.ng/"), { email: null, phone: null });
});

test("Shopify and WordPress sites are recognised", () => {
  assert.equal(platformOf('<script src="https://cdn.shopify.com/s/files/x.js">'), "Shopify");
  assert.equal(platformOf('<link href="/wp-content/themes/a.css">'), "WordPress");
  assert.equal(platformOf("<html></html>"), null);
});

test("web roles are the hiring signal", () => {
  assert.ok(WEB_ROLE.test("Senior Frontend Engineer"));
  assert.ok(WEB_ROLE.test("Product Designer"));
  assert.ok(!WEB_ROLE.test("Accountant"));
});

test("the finder starts off, at 20 a day, and keeps numbers in range", () => {
  assert.deepEqual(cleanPreferences({}).leads, { on: false, city: "", perDay: 20 });
  assert.deepEqual(cleanPreferences({ leads: { on: true, city: "Lagos <b>", perDay: 500 } }).leads, { on: true, city: "Lagos b", perDay: 50 });
});

test("a city's map box is used; a whole state or country is refused", () => {
  assert.deepEqual(cityBox({ boundingbox: ["8.9043305", "9.2243305", "7.3292974", "7.6492974"] }), [8.9043305, 7.3292974, 9.2243305, 7.6492974]);
  assert.equal(cityBox({ boundingbox: ["4", "14", "3", "15"] }), null);
  assert.equal(cityBox(undefined), null);
});

## Angular host setup

Register the metadata field types and the panel wrapper using the exported Formly configuration.
In the Angular host, import the Material field types and configure the translation service used by the vocabulary dialog:

```ts
import { NgModule } from '@angular/core';
import { FormlyModule } from '@ngx-formly/core';
import { FormlyMaterialModule } from '@ngx-formly/material';
import { TranslateModule } from '@ngx-translate/core';
import { metadataFormlyConfig } from '@iqb/metadata-components';

@NgModule({
  imports: [
    FormlyModule.forRoot(metadataFormlyConfig),
    FormlyMaterialModule,
    TranslateModule.forRoot()
  ]
})
export class AppModule {}
```

If the host already configures translations, keep that setup.
To combine registrations, spread `metadataFormlyConfig.types` and `metadataFormlyConfig.wrappers`
into the corresponding arrays in the host's Formly configuration. Host-specific defaults can be added there.

# Release notes

## 1.3.0 — Empty values are not reported

- A field that holds nothing is left out of what the form reports: a text emptied again or holding blanks
  only, a list nothing is left in, a time (`isPeriodSeconds`) set back to 0:00. A text in several languages
  is reported in the languages it was written in. A yes/no field and a number, 0 included, are reported as
  before. A field the form does not report has no value: the host replaces the entries of a profile rather
  than merging into them.
- Empty values saved before are left out with the next edit: opening them saves nothing, nor does opening
  entries saved in another order than the profile's. An edit is saved in the profile's order.
- 1.2.0 is taken back: a yes/no field nobody switched is saved only when the host gives it a start value,
  as in 1.1.1.

## 1.1.1

- The vocabulary dialog is headed by the label of the profile field it was opened from, in the host's
  language, rather than by the title of the vocabulary. A host that opens the dialog without a label
  (`NestedTreeParameters.label`) still gets the vocabulary's title.

## 1.1.0 — Metadata in the language of the host

- `language` is the language of the host's interface. Group and field names, yes/no texts, the terms
  in the vocabulary dialog, the inline selection and the chips appear in it where the profile and the
  vocabulary bring it, else in the first language they bring. The host translates no metadata; a
  vocabulary without German no longer shows empty terms.
- Saved metadata keep what the profile and the vocabulary bring: a chosen term with its labels in
  every language (from the vocabulary, or from `text` in the host's dictionary), a field with its name
  from the profile, a yes/no value with its text in every language. Typed text is saved under `language`.
- `prefLabel` and `title` of vocabularies are typed as `Record<string, string>`.

## 1.0.2

- Show the full label of a term that is already chosen when the vocabulary dialog opens again. For a term shown without numbering, the dialog cut off the first word, and confirming saved the shortened label.

## 1.0.1

- Support metadata profiles 0.11 and 0.12.
- Keep values and labels scoped to the active profile when switching between unit and item forms.

## 1.0.0 — Angular 21

### Summary

The library now targets Angular 21. Its peer dependencies require Angular 21,
and its published package is built with Angular 21. Angular 20 consumers must
remain on the 0.3.x release line.

### Changes

- Updated the library build toolchain to Angular 21.
- Removed CDK as a bundled runtime dependency; consumers provide it through
  the peer dependency.
- Removed the unused `ngx-build-plus` dependency.

---

## 0.3.3 — Inline vocabulary: checkbox / radio selection

### Summary

The `vocabInline` field type now renders the appropriate control based on
`allowMultipleValues`:

- **Checkboxes** when `allowMultipleValues: true`.
- **Radio buttons** when `allowMultipleValues: false`.

Radio buttons support **deselection** — clicking an already-selected option
clears the value, since the field is optional.

### Changes

- Template branches between `<mat-checkbox>` and `<mat-radio-button>`.
- Radio click handler toggles selection off when the active option is clicked again.
- Fixed a visual state bug: the radio button's checked state now updates correctly
  after each interaction.
- Unit-test suite added for both rendering modes and deselect/select behaviour.

### Upgrade notes

**Non-breaking.** The public API and stored data format (`VocabularyEntry[]`) are unchanged.

---

## 0.2.5 - Release stabilization

### Summary

This release stabilizes the Angular 20 metadata-components package line after
the resolver decoupling work.

### Changes

- Relaxed the `@iqbspecs/metadata-values` peer dependency to `^3.0.1`, so
  consumers can install compatible patch releases such as `3.0.2`.
- Restored a reproducible Angular 20 dependency tree for local development and
  CI.
- Added translated labels for the vocabulary dialog action buttons.
- Matched vocabulary URLs case-insensitively when opening vocabulary dialogs.
- Cleaned up README package references and release notes formatting.

## 0.2.3 — Resolver decoupling

### Summary

The metadata component is decoupled from the vocabulary/resolver logic. Instead
of receiving vocabularies and a vocabulary dictionary directly, the component now
takes a single `vocabularyProvider` that it queries on demand. The component can
also be bootstrapped as a web component.

### Breaking changes — component inputs

| Before (≤ 0.2.x)                            | After                |
| ------------------------------------------- | -------------------- |
| `profile`                                   | `profileData`        |
| `metadata`                                  | `metadataValues`     |
| `vocabularies` + `vocabulariesIdDictionary` | `vocabularyProvider` |

`(metadataChange)` is unchanged. The component selector remains `iqb-profile-form`.

Previously consumers pushed vocabularies and the dictionary into the component,
which stored them internally. The component now pulls them from the provider, so
consumers no longer pre-resolve or pass that data.

#### Angular component

Before:

```html
<iqb-profile-form
  [profile]="profile"
  [metadata]="metadata"
  [vocabularies]="vocabularies"
  [vocabulariesIdDictionary]="vocabulariesIdDictionary"
  (metadataChange)="onMetadataChange($event)">
</iqb-profile-form>
```

After:

```html
<iqb-profile-form
  [profileData]="profile"
  [metadataValues]="metadata"
  [vocabularyProvider]="metadataResolver"
  (metadataChange)="onMetadataChange($event)">
</iqb-profile-form>
```

#### Web component

Set the same inputs as properties on the `metadata-profile-form` element after
calling `bootstrapMetadataWebComponents()`. Profile and metadata are passed as
JSON strings:

```js
const form = document.getElementById('metadata-form');
form.profileData = JSON.stringify(profile);
form.metadataValues = JSON.stringify(metadata);
form.vocabularyProvider = metadataResolver;
form.addEventListener('metadataChange', e => onMetadataChange(e.detail));
```

### Providing vocabularies

`vocabularyProvider` must implement the `VocabularyProvider` interface, exported
from this package. The component calls two methods:

```ts
import { VocabularyProvider, Vocab, VocabularyEntry } from '@iqb/metadata-components';

interface VocabularyProvider {
  getVocabularies(): Vocab[];
  getVocabularyDictionary(): Record<string, VocabularyEntry>;
}
```

`MetadataResolver` from `@iqb/metadata-resolver` implements this interface, so in
most cases you pass a configured `MetadataResolver` instance directly:

```ts
const metadataResolver = new MetadataResolver({ cache: true });
await metadataResolver.loadVocabularies(profile);
// pass metadataResolver as [vocabularyProvider]
```

`Vocab` and `VocabularyEntry` are exported from this package, so a custom provider
can import the exact types it must return.

### Additional changes

- Spec migration: models now derive from `@iqbspecs/metadata-profile` and
  `@iqbspecs/metadata-values` instead of the legacy `@iqb/metadata` package.
- New `vocabInline` field type (`FormlyInlineComponent`) for vocabulary fields
  with `selectionMode: "IN_FORM"`.
- `@angular/forms` and `rxjs` are now declared as peer dependencies.
- Removed a broken `exports` entry from the package manifest.

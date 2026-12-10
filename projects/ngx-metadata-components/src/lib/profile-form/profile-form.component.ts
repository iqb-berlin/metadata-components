/* eslint-disable no-console */
/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable import/no-extraneous-dependencies */
import {
  AfterViewInit, Component, ElementRef, Input, OnDestroy, OnInit,
  ViewEncapsulation, signal, effect, untracked,
  ChangeDetectorRef,
  output
} from '@angular/core';
import { FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms';
import {
  MDProfile,
  MDProfileEntry,
  MDProfileGroup,
  ProfileEntryParametersBoolean,
  ProfileEntryParametersText,
  ProfileEntryParametersVocabulary,
  ProfileEntryParametersNumber,
  LanguageCodedText
} from '@iqbspecs/metadata-profile';
import { FormlyFieldConfig, FormlyFormOptions, FormlyModule } from '@ngx-formly/core';
import { MetadataValue, SimpleValue } from '@iqbspecs/metadata-values';
import { VocabularyProvider } from '../models/vocabulary-provider.interface';
import {
  MetadataProfileValues,
  StoredVocabularyEntry,
  UnitMetadataValues
} from '../models/metadata-values.interface';
import { MetadataService } from '../services/metadata.service';
import { DurationService } from '../services/duration.service';
import { VocabularyEntry } from '../models/vocabulary.class';
import { LanguageTexts, pickText, toLanguageTexts } from '../utils/language-text';

interface FormlyConfigProps {
  label: string;
  min?: number;
  max?: number;
  autosize?: boolean;
  autosizeMinRows?: number;
  autosizeMaxRows?: number;
  trueLabel?: string;
  falseLabel?: string;
}

interface ProfileItemKeyValue {
  label: string;
  /** The field's name in every language the profile brings: what is saved with the value. */
  labels: LanguageCodedText[];
  type: string;
  parameters: ProfileEntryParametersNumber | ProfileEntryParametersBoolean | ProfileEntryParametersText |
  ProfileEntryParametersVocabulary | null;
}

type ModelValueEntry = [string, ModelValue];

type ModelValue = string | number | boolean | Record<string, string> | VocabularyEntry[];

@Component({
  selector: 'iqb-profile-form',
  templateUrl: './profile-form.component.html',
  styleUrls: ['./profile-form.component.scss'],
  imports: [FormsModule, ReactiveFormsModule, FormlyModule],
  encapsulation: ViewEncapsulation.None
})
export class ProfileFormComponent implements OnInit, AfterViewInit, OnDestroy {
  private profileSignal = signal<MDProfile | undefined>(undefined);
  private metadataSignal = signal<Partial<UnitMetadataValues>>({});
  private languageSignal = signal<string>('de');
  private formlyWrapperSignal = signal<string>('');
  private panelExpandedSignal = signal<boolean>(false);
  private vocabularyProviderSignal = signal<VocabularyProvider | undefined>(undefined);
  private readonlySignal = signal<boolean>(false);

  @Input()
  set vocabularyProvider(value: VocabularyProvider | undefined) {
    if (value) {
      this.vocabularyProviderSignal.set(value);
    }
  }

  @Input()
  set profileData(value: MDProfile | string | undefined) {
    if (!value) return;

    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        this.profileSignal.set(parsed);
      } catch (e) {
        console.error('Invalid profile JSON', e);
      }
    } else {
      this.profileSignal.set(value);
    }
  }

  @Input()
  set metadataValues(value: Partial<UnitMetadataValues> | string | undefined) {
    if (!value) return;

    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        this.metadataSignal.set(parsed);
      } catch (e) {
        console.error('Invalid metadata JSON', e);
      }
    } else {
      this.metadataSignal.set(value);
    }
  }

  /**
   * The language of the host's interface. Names, terms and texts of the profile and its vocabularies
   * are shown in it where they bring it, else in the first language they bring; typed text is saved
   * under it. The host translates no metadata.
   */
  @Input()
  set language(value: string) {
    if (value) {
      this.languageSignal.set(value);
      this.metadataService.setLanguage(value);
    }
  }

  @Input()
  set formlyWrapper(value: string) {
    this.formlyWrapperSignal.set(value || '');
  }

  @Input()
  set panelExpanded(value: boolean) {
    this.panelExpandedSignal.set(value || false);
  }

  @Input()
  set readonly(value: boolean | string | null | undefined) {
    this.readonlySignal.set(ProfileFormComponent.coerceBooleanInput(value));
  }

  private static coerceBooleanInput(value: boolean | string | null | undefined): boolean {
    return value === true || value === '' || value === 'true';
  }

  // @Input() set vocabularies(value: Vocab[]) {
  //   if (value && value.length > 0) {
  //     this.metadataService.storeVocabularies(value);
  //   }
  // }

  // @Input() set vocabulariesIdDictionary(value: Record<string, VocabIdDictionaryValue>) {
  //   if (value && Object.keys(value).length > 0) {
  //     this.metadataService.storeVocabulariesIdDictionary(value);
  //   }
  // }

  metadataChange = output<Partial<UnitMetadataValues>>();

  form = signal(new FormGroup({}));
  fields = signal<FormlyFieldConfig[]>([]);
  model = signal<Record<string, ModelValue>>({});
  private formState = { readonly: false };

  formlyOptions: FormlyFormOptions = {
    formState: this.formState
  };

  private profileItemKeys: Record<string, ProfileItemKeyValue> = {};
  private modelChangeSuppressionDepth = 0;
  // The values as last loaded or saved; formly writes edits into the model object itself.
  private savedValues = ProfileFormComponent.valuesOf({});
  private readonly nativeInputHandler = (event: Event): void => this.onFormInput(event);

  constructor(
    public metadataService: MetadataService,
    private cdr: ChangeDetectorRef,
    private elementRef: ElementRef<HTMLElement>
  ) {
    this.formlyOptions = {
      formState: this.formState,
      detectChanges: () => {
        this.cdr.detectChanges();
      }
    };
    effect(() => {
      const profile = this.profileSignal();
      if (profile) {
        this.loadProfile();
      }
    });

    effect(() => {
      const provider = this.vocabularyProviderSignal();
      if (provider) {
        this.metadataService.setVocabularyProvider(provider);
      }
    });

    effect(() => {
      const metadata = this.metadataSignal();
      const profile = this.profileSignal();
      const resolver = this.vocabularyProviderSignal();

      if (!resolver) return;
      if (!metadata || !profile) return;

      // Check if vocabularies are loaded in resolver
      const vocabs = resolver.getVocabularies();
      if (vocabs.length === 0) return;

      if (Object.keys(metadata).length > 0) {
        const newModel = this.mapMetadataValuesToFormlyModel(
          this.findCurrentProfileMetadata(metadata.profiles)
        );
        this.setModelFromMetadata(newModel);
      }
    });

    effect(() => {
      const readonly = this.readonlySignal();

      this.runWithoutModelChange(() => {
        this.formState.readonly = readonly;
        this.cdr.detectChanges();
      });
    });

    effect(onCleanup => {
      const subscription = this.form().valueChanges
        .subscribe(value => this.onModelChange(value as Record<string, ModelValue>));
      onCleanup(() => subscription.unsubscribe());
    });
  }

  ngOnInit() {
    const currentProfile = this.profileSignal();
    if (currentProfile) {
      this.loadProfile();
    }
  }

  ngAfterViewInit(): void {
    this.elementRef.nativeElement.addEventListener('input', this.nativeInputHandler, true);
    this.elementRef.nativeElement.addEventListener('change', this.nativeInputHandler, true);
  }

  private getProfile(): MDProfile | undefined {
    return this.profileSignal();
  }

  private getMetadata(): Partial<UnitMetadataValues> {
    return this.metadataSignal();
  }

  private getLanguage(): string {
    return this.languageSignal();
  }

  private getFormlyWrapper(): string {
    return this.formlyWrapperSignal();
  }

  private getPanelExpanded(): boolean {
    return this.panelExpandedSignal();
  }

  private loadProfile() {
    const currentProfile = this.getProfile();
    if (!currentProfile) return;

    this.runWithoutModelChange(() => {
      this.profileItemKeys = {};
      this.fields.set(this.mapProfileToFormlyFieldConfig(currentProfile));
      // Formly retains controls in the previous group when the field configuration changes.
      this.form.set(new FormGroup({}));

      // Reading metadata or model here must not make edits rebuild the profile form.
      untracked(() => {
        const currentMetadata = this.getMetadata();
        const newModel = this.mapMetadataValuesToFormlyModel(
          this.findCurrentProfileMetadata(currentMetadata.profiles)
        );
        this.setModelFromMetadata(newModel);
      });
    });
  }

  private setModelFromMetadata(model: Record<string, ModelValue>): void {
    this.savedValues = ProfileFormComponent.valuesOf(this.asTheFormHoldsIt(model));
    // Formly syncs a new model reference into the form at check time,
    // which fires form.valueChanges outside the suppression window below.
    // Only publish models that actually changed, otherwise the sync loops
    // model -> form -> valueChanges -> onModelChange -> model forever.
    if (ProfileFormComponent.isContentEqual(model, this.model())) return;
    this.runWithoutModelChange(() => {
      this.model.set(model);
      queueMicrotask(() => this.cdr.detectChanges());
    });
  }

  private static isContentEqual(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  // The values of a model to compare one with another: without the order of keys and without empty
  // values, which formly reports for fields nobody filled in (a text in several languages: {de: undefined}).
  private static valuesOf(model: Record<string, ModelValue>): string {
    return JSON.stringify(ProfileFormComponent.withoutEmpty(model) ?? {});
  }

  private static withoutEmpty(value: unknown): unknown {
    if (value === undefined || value === null) return undefined;
    if (Array.isArray(value)) return value.map(element => ProfileFormComponent.withoutEmpty(element));
    if (typeof value !== 'object') return value;
    const entries = Object.keys(value).sort()
      .map(key => [key, ProfileFormComponent.withoutEmpty((value as Record<string, unknown>)[key])])
      .filter(([, nested]) => nested !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }

  private runWithoutModelChange(action: () => void): void {
    this.modelChangeSuppressionDepth += 1;
    try {
      action();
    } finally {
      queueMicrotask(() => {
        this.modelChangeSuppressionDepth -= 1;
      });
    }
  }

  private findCurrentProfileMetadata(metadata: MetadataProfileValues[] | undefined): MetadataProfileValues | undefined {
    if (!metadata || !metadata.length) return undefined;
    const currentProfile = this.getProfile();
    const byId = metadata.find(data => data.profileId === currentProfile?.id);
    if (byId) return byId;
    return metadata.find(data => (data as any).isCurrent === true);
  }

  private static getFormlyType(entry: MDProfileEntry): string {
    let type: string = entry.type.toUpperCase();
    if (type === 'TEXT' && (entry.parameters as any)?.format?.toUpperCase() === 'MULTILINE') {
      type = 'TEXTAREA';
    } else if (type === 'NUMBER' && (entry.parameters as any)?.isPeriodSeconds) {
      type = 'DURATION';
    } else if (type === 'VOCABULARY' &&
      (entry.parameters as any)?.selectionMode?.toUpperCase().replace('-', '_') === 'IN_FORM') {
      type = 'VOCABULARY_INLINE';
    }
    const typesMapping: Record<string, string> = {
      TEXT: 'input',
      BOOLEAN: 'formlyToggle',
      NUMBER: 'number',
      DURATION: 'duration',
      VOCABULARY: 'chips',
      VOCABULARY_INLINE: 'vocabInline',
      TEXTAREA: 'textarea'
    };
    return typesMapping[type];
  }

  private static extractLabelText(label: LanguageTexts, language: string): string {
    if (typeof label === 'string') {
      return label;
    }
    return pickText(label, language) || 'Unknown';
  }

  // Texts in every language they bring; a plain string, which has none, counts as the given language.
  private static withLanguage(texts: LanguageTexts, language: string): LanguageCodedText[] {
    return toLanguageTexts(texts).map(text => (text.lang ? text : { ...text, lang: language }));
  }

  // //////////////////////////////////
  // Formly Model To Metadata Values //
  // //////////////////////////////////
  private mapFormlyModelToMetadataValues(
    model: Record<string, ModelValue>,
    profileId: string,
    inProfileOrder: boolean
  ): MetadataProfileValues {
    return this.mapFormlyModelToMetadataValueEntries(Object.entries(model), profileId, inProfileOrder);
  }

  private mapFormlyModelToMetadataValueEntries(
    allEntries: ModelValueEntry[],
    profileId: string,
    inProfileOrder: boolean
  ): MetadataProfileValues {
    const currentLanguage = this.getLanguage();
    const entries = allEntries
      .filter(([id, value]) => Object.hasOwn(this.profileItemKeys, id) && value !== undefined && value !== null);
    return {
      entries: (inProfileOrder ? this.inProfileOrder(entries) : entries)
        .map(entry => ({
          id: entry[0],
          label: this.profileItemKeys[entry[0]].labels.length ?
            this.profileItemKeys[entry[0]].labels :
            [{ lang: currentLanguage, value: this.profileItemKeys[entry[0]].label }],
          value: this.mapFormlyModelValueToMetadataValue(entry)
        })),
      profileId,
      order: 0
    };
  }

  /**
   * A switch nobody touched shows its false label but has no value. Once a field of the profile has an
   * answer -- a switch set by hand, to either side, included -- it is saved as what it shows; until then
   * the switches stay unsaved. Once saved, false is a value like any other and stays when the other
   * answers are emptied again.
   */
  private withUntouchedBooleansAsFalse(model: Record<string, ModelValue>): Record<string, ModelValue> {
    const isUnset = (value: ModelValue | undefined) => value === undefined || value === null;
    const hasAnswer = Object.entries(model).some(([id, value]) => Object.hasOwn(this.profileItemKeys, id) &&
      !isUnset(value) && ProfileFormComponent.isAnswer(this.profileItemKeys[id].type, value));
    if (!hasAnswer) return model;
    return {
      ...model,
      ...Object.fromEntries(Object.entries(this.profileItemKeys)
        .filter(([id, item]) => item.type === 'BOOLEAN' && isUnset(model[id]))
        .map(([id]) => [id, false]))
    };
  }

  /**
   * The model with the switches it has no value for taken from the stored metadata. A switch cannot be
   * emptied, so one the form reports as unset while a value is stored has not been loaded into the form:
   * without vocabularies the metadata effect does not load back what was saved, the switches included.
   */
  private withStoredBooleans(
    model: Record<string, ModelValue>,
    metadata: Partial<UnitMetadataValues>
  ): Record<string, ModelValue> {
    const stored = this.findCurrentProfileMetadata(metadata.profiles)?.entries ?? [];
    const storedBooleans = stored
      .filter(entry => this.profileItemKeys[entry.id]?.type === 'BOOLEAN' &&
        (model[entry.id] === undefined || model[entry.id] === null))
      .map(entry => [entry.id, this.mapMetaDataEntriesValueToFormlyModelValue(entry.value, entry.id)] as const)
      .filter(([, value]) => typeof value === 'boolean');
    return storedBooleans.length ? { ...model, ...Object.fromEntries(storedBooleans) } : model;
  }

  /**
   * A loaded model as the form holds it, and so echoes it back: a text in several languages keeps only
   * the languages the profile offers it in.
   */
  private asTheFormHoldsIt(model: Record<string, ModelValue>): Record<string, ModelValue> {
    return Object.fromEntries(Object.entries(model).map(([id, value]) => {
      const textLanguages = (this.profileItemKeys[id]?.parameters as ProfileEntryParametersText | null)
        ?.textLanguages;
      if (this.profileItemKeys[id]?.type !== 'TEXT' || !textLanguages || textLanguages.length <= 1 ||
        !value || typeof value !== 'object' || Array.isArray(value)) return [id, value];
      return [id, Object.fromEntries(Object.entries(value).filter(([lang]) => textLanguages.includes(lang)))];
    }));
  }

  // The form reports its fields in the profile's order: entries saved in another one would read as changed.
  private inProfileOrder(entries: ModelValueEntry[]): ModelValueEntry[] {
    const ids = Object.keys(this.profileItemKeys);
    return [...entries].sort(([a], [b]) => ids.indexOf(a) - ids.indexOf(b));
  }

  /** Whether a value says something: the form also keeps fields that were emptied again. */
  private static isAnswer(type: string, value: ModelValue): boolean {
    if (type === 'BOOLEAN') return typeof value === 'boolean';
    if (type === 'NUMBER') return typeof value === 'number' && !Number.isNaN(value);
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.values(value).some(text => !!text?.trim());
    return typeof value === 'string' && !!value.trim();
  }

  private mapFormlyModelValueToMetadataValue(
    modelValueEntry: ModelValueEntry
  ): StoredVocabularyEntry[] | LanguageCodedText[] | SimpleValue {
    const type = this.profileItemKeys[modelValueEntry[0]]?.type;
    const currentLanguage = this.getLanguage();

    if (type === 'TEXT') {
      if (typeof modelValueEntry[1] === 'string') {
        return [{ lang: currentLanguage, value: modelValueEntry[1] }];
      }
      const textWithLanguages = Object.entries(modelValueEntry[1]);
      return textWithLanguages
        .map(twl => ({ lang: twl[0], value: twl[1] as string }));
    }
    if (type === 'VOCABULARY') {
      const result: StoredVocabularyEntry[] = (modelValueEntry[1] as VocabularyEntry[])
        .map(vocabEntry => {
          const entry: StoredVocabularyEntry = {
            id: vocabEntry.id,
            label: vocabEntry.text?.map(t => ({ lang: t.lang, value: t.value })) ?? [],
            // Spec-Feld 'annotation' = SKOS-notation (Nummerierung); Anzeige via hideNumbering.
            annotation: (vocabEntry.notation ?? [])
              .map(n => ({ lang: currentLanguage, value: n }))
          };
          return entry;
        });
      return result;
    }
    if (type === 'BOOLEAN') {
      return {
        raw: modelValueEntry[1].toString(),
        asText: this.getBooleanTypeTexts(modelValueEntry[0], modelValueEntry[1] as boolean)
      };
    }
    if (type === 'NUMBER') {
      const params = this.profileItemKeys[modelValueEntry[0]]?.parameters as ProfileEntryParametersNumber;
      if (params?.isPeriodSeconds) {
        const duration = DurationService.convertSecondsToMinutes(Number(modelValueEntry[1]));
        return {
          raw: modelValueEntry[1].toString(),
          asText: [{ lang: currentLanguage, value: `${duration.minutes}:${duration.seconds}` }]
        };
      }
      return {
        raw: modelValueEntry[1].toString(),
        asText: [{ lang: currentLanguage, value: modelValueEntry[1].toString() }]
      };
    }
    return {
      raw: modelValueEntry[1].toString(),
      asText: [{ lang: currentLanguage, value: modelValueEntry[1].toString() }]
    };
  }

  // The text for yes or no in every language the profile brings it; without one, `true` or `false`.
  private getBooleanTypeTexts(key: string, value: boolean): LanguageCodedText[] {
    const params = this.profileItemKeys[key].parameters as ProfileEntryParametersBoolean | null;
    const texts = ProfileFormComponent.withLanguage(value ? params?.trueLabel : params?.falseLabel, this.getLanguage());
    return texts.length ? texts : [{ lang: this.getLanguage(), value: value.toString() }];
  }

  // //////////////////////////////////
  // Metadata Values To Formly Model //
  // //////////////////////////////////

  private mapMetadataValuesToFormlyModel(metadata: MetadataProfileValues | undefined): Record<string, ModelValue> {
    if (!metadata || !metadata.entries) return {};
    return this.mapMetaDataEntriesToFormlyModel(metadata.entries);
  }

  private mapMetaDataEntriesToFormlyModel(entries: MetadataValue[]): Record<string, ModelValue> {
    const model: Record<string, ModelValue> = {};
    let triggerSaving = false;
    entries.forEach((entry: MetadataValue) => {
      if (!Object.hasOwn(this.profileItemKeys, entry.id)) return;
      const storedValue = this.mapMetaDataEntriesValueToFormlyModelValue(entry.value, entry.id);
      if (this.isStoredValueValidForFormlyField(entry.id, storedValue)) {
        model[entry.id] = storedValue;
      } else {
        triggerSaving = true;
      }
    });
    if (triggerSaving) {
      const form = untracked(this.form);
      setTimeout(() => {
        if (this.form() === form) this.onModelChange();
      });
    }
    return model;
  }

  private isStoredValueValidForFormlyField(id: string, value: ModelValue): boolean {
    const type = this.profileItemKeys[id]?.type;

    if (value !== undefined) {
      if (!type) return false;

      if (type === 'TEXT' && !(typeof value === 'string' || typeof value === 'object')) return false;

      if (type === 'VOCABULARY' && !Array.isArray(value)) return false;
      if (type === 'BOOLEAN' && !(typeof value === 'boolean')) return false;
      if (type === 'NUMBER' && !(typeof value === 'number')) return false;
    }

    return true;
  }

  private mapMetaDataEntriesValueToFormlyModelValue(
    value: StoredVocabularyEntry[] | LanguageCodedText[] | SimpleValue,
    entryId?: string
  ): ModelValue {
    if (Array.isArray(value)) {
      if (value.length) {
        const valueElement = value[0];
        const hasLanguage = Object.prototype.hasOwnProperty.call(valueElement, 'lang');
        const hasId = Object.prototype.hasOwnProperty.call(valueElement, 'id');

        if (hasLanguage && !hasId) {
          const params = entryId ? this.profileItemKeys[entryId]?.parameters : null;
          const hasTextLanguages = params && 'textLanguages' in params && (params as any).textLanguages?.length > 1;

          if (!hasTextLanguages) {
            const currentLang = this.getLanguage();
            const match = (value as LanguageCodedText[]).find(v => v.lang === currentLang);
            return match?.value || (value as LanguageCodedText[])[0]?.value || '';
          }

          return (value as LanguageCodedText[]).reduce((obj, currentValue) => ({
            ...obj,
            [currentValue.lang]: currentValue.value
          }), {});
        }

        if (hasId) {
          const vocabDict = this.metadataService.vocabulariesIdDictionary();
          const params = entryId ? this.profileItemKeys[entryId]?.parameters as any : null;
          const hideNumbering = params?.hideNumbering || false;
          return (value as StoredVocabularyEntry[]).map(v => {
            const rawLabels = v.label ?? (v as any).text ?? [];
            const textLabels: { lang: string, value: string }[] = rawLabels
              .map((l: any) => ({ lang: l.lang, value: l.value }));
            const dictEntry = vocabDict[v.id];

            if (!dictEntry) {
              const savedLabel = pickText(textLabels, this.getLanguage()) ||
                v.id.split('/').pop() ||
                v.id;
              // Ohne Dictionary die Nummerierung aus dem Spec-Feld 'annotation' rekonstruieren.
              const savedNotation = (v.annotation ?? [])
                .map(a => a.value)
                .filter(n => !!n);
              const savedNotationStr = savedNotation[0] || '';
              return {
                id: v.id,
                name: `${hideNumbering ? '' : savedNotationStr} ${savedLabel}`.trim(),
                notation: savedNotation,
                text: textLabels
              };
            }

            // The term as the host's dictionary has it, in every language: shown in the form's
            // language, saved in all of them (this also heals labels once saved with the numbering).
            const label = pickText(dictEntry.text, this.getLanguage()) || dictEntry.name || '';
            const notation = dictEntry.notation?.[0] || '';
            return {
              id: v.id,
              name: `${hideNumbering ? '' : notation} ${label}`.trim(),
              notation: notation ? [notation] : [] as string[],
              text: dictEntry.text?.length ? dictEntry.text : [{ lang: this.getLanguage(), value: label }]
            };
          });
        }
      }
      return [];
    }
    const raw = typeof value === 'string' ? value : (value as SimpleValue).raw;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return parseInt(raw, 10);
  }

  // ///////////////////////////
  // Profile to Formly Config //
  // ///////////////////////////

  private mapProfileToFormlyFieldConfig(profile: MDProfile): FormlyFieldConfig[] {
    if (profile) {
      const groups = profile?.groups;
      const currentFormlyWrapper = this.getFormlyWrapper();
      const currentPanelExpanded = this.getPanelExpanded();
      const language = this.getLanguage();

      return groups?.map((group: MDProfileGroup) => ({
        wrappers: currentFormlyWrapper ? [currentFormlyWrapper] : undefined,
        props: {
          label: ProfileFormComponent.extractLabelText(group.label, language),
          expanded: currentPanelExpanded
        },
        fieldGroup: group.entries
          .map((entry: MDProfileEntry) => {
            this.registerProfileItem(entry);
            return ProfileFormComponent.getFormlyField(entry, language);
          })
      }));
    }
    return [];
  }

  private static getFormlyField(entry: MDProfileEntry, language: string): FormlyFieldConfig {
    const props: FormlyConfigProps = {
      ...(entry.parameters as any),
      label: ProfileFormComponent.extractLabelText(entry.label, language)
    };

    if (entry.type.toUpperCase() === 'BOOLEAN' && entry.parameters) {
      const boolParams = entry.parameters as ProfileEntryParametersBoolean;
      if (boolParams.trueLabel) {
        props.trueLabel = ProfileFormComponent.extractLabelText(boolParams.trueLabel, language);
      }
      if (boolParams.falseLabel) {
        props.falseLabel = ProfileFormComponent.extractLabelText(boolParams.falseLabel, language);
      }
    }

    if (entry.type.toUpperCase() === 'NUMBER') {
      const params = entry.parameters as any;
      if (ProfileFormComponent.getFormlyType(entry) !== 'duration') {
        props.min = params?.minValue === null ? undefined : params?.minValue;
        props.max = params?.maxValue === null ? undefined : params?.maxValue;
      }
    } else if (entry.type.toUpperCase() === 'TEXT') { //
      const params = entry.parameters as any;

      if (ProfileFormComponent.getFormlyType(entry) === 'textarea') {
        props.autosize = true;
        props.autosizeMinRows = 3;
        props.autosizeMaxRows = 10;
      }

      if (params?.textLanguages && params.textLanguages.length > 1) {
        return {
          key: entry.id,
          fieldGroup: params.textLanguages
            .map((textLanguage: string) => ProfileFormComponent.createFormlyField(
              textLanguage,
              entry,
              ProfileFormComponent.withLanguageLabel(props, textLanguage)
            ))
        };
      }
    }

    return ProfileFormComponent.createFormlyField(entry.id, entry, props);
  }

  private static withLanguageLabel(props: FormlyConfigProps, language: string): FormlyConfigProps {
    return {
      ...props,
      label: `(${language}) ${props.label}`
    };
  }

  private static createFormlyField(key: string, entry: MDProfileEntry, props: FormlyConfigProps): FormlyFieldConfig {
    return {
      key,
      type: ProfileFormComponent.getFormlyType(entry),
      props,
      expressions: {
        'props.disabled': 'formState.readonly',
        'props.readonly': 'formState.readonly'
      }
    };
  }

  private registerProfileItem(entry: MDProfileEntry): void {
    this.profileItemKeys[entry.id] = {
      label: ProfileFormComponent.extractLabelText(entry.label, this.getLanguage()),
      labels: ProfileFormComponent.withLanguage(entry.label, this.getLanguage()),
      type: entry.type.toUpperCase(),
      parameters: entry.parameters
    };
  }

  onModelChange(modelValue?: Record<string, ModelValue>): void {
    if (this.modelChangeSuppressionDepth > 0 || this.readonlySignal()) {
      return;
    }

    const currentProfile = this.getProfile();
    const existingMetadata = this.getMetadata();

    if (!currentProfile) return;

    const reportedModel = modelValue ?? this.form().getRawValue() as Record<string, ModelValue>;
    const currentModel = this.withStoredBooleans(reportedModel, existingMetadata);
    // switches taken from what was saved come from an edit, which was saved in the profile's order
    const hasStoredBooleans = currentModel !== reportedModel;

    // Formly echoes the loaded values back, and a stored value it cannot show is dropped by a save on
    // load: neither is an edit, and only an edit saves untouched switches -- opening a unit does not.
    // An edit is saved in the profile's order, the order in which formly echoes it on the next load.
    const isEdit = ProfileFormComponent.valuesOf(currentModel) !== this.savedValues;
    const model = isEdit ? this.withUntouchedBooleansAsFalse(currentModel) : currentModel;
    const currentMetadata = this.withProfileMetadata(
      existingMetadata,
      this.mapFormlyModelToMetadataValues(model, currentProfile.id, isEdit || hasStoredBooleans)
    );
    // what is saved now; the metadata effect, which would load it, waits for vocabularies
    this.savedValues = ProfileFormComponent.valuesOf(model);
    // Re-emitting unchanged metadata would re-trigger the metadata effect
    // (fresh object identity every round) and with it the endless
    // model/form/valueChanges cycle that freezes the tab.
    if (ProfileFormComponent.isContentEqual(currentMetadata, existingMetadata)) return;
    this.metadataSignal.set(currentMetadata);
    this.metadataChange.emit(currentMetadata);
  }

  // The given metadata with the profile's values replaced by the given ones.
  private withProfileMetadata(
    existingMetadata: Partial<UnitMetadataValues>,
    metadata: MetadataProfileValues
  ): Partial<UnitMetadataValues> {
    const currentMetadata: Partial<UnitMetadataValues> = {
      ...existingMetadata,
      profiles: existingMetadata.profiles ? [...existingMetadata.profiles] : undefined
    };

    if (currentMetadata && currentMetadata.profiles) {
      const index = currentMetadata.profiles!
        .findIndex((data: MetadataProfileValues) => data.profileId === metadata.profileId);
      if (index < 0) {
        currentMetadata.profiles!.push(metadata);
      } else {
        currentMetadata.profiles![index] = metadata;
      }
    } else {
      currentMetadata.profiles = [metadata];
    }

    currentMetadata.profiles = this.assignProfileOrder(currentMetadata.profiles);
    return currentMetadata;
  }

  onFormInput(event: Event): void {
    const form = this.form();
    queueMicrotask(() => {
      if (this.form() === form) this.onModelChange(this.getModelWithDomInputValue(event));
    });
  }

  private getModelWithDomInputValue(event: Event): Record<string, ModelValue> {
    const currentModel = {
      ...this.model(),
      ...this.form().getRawValue() as Record<string, ModelValue>
    };
    const target = event.target;

    if (!(target instanceof HTMLInputElement) || target.type !== 'number') {
      return currentModel;
    }

    const key = this.getKeyFromInput(target);
    if (!key) return currentModel;

    const type = this.profileItemKeys[key]?.type;
    if (type !== 'NUMBER') return currentModel;

    const params = this.profileItemKeys[key]?.parameters as ProfileEntryParametersNumber | null;
    if (params?.isPeriodSeconds) {
      const durationRoot = target.closest('iqb-formly-duration');
      const durationInputs = Array.from(durationRoot?.querySelectorAll('input[type="number"]') || []);
      const minutes = Number((durationInputs[0] as HTMLInputElement | undefined)?.value || 0);
      const seconds = Number((durationInputs[1] as HTMLInputElement | undefined)?.value || 0);
      return {
        ...currentModel,
        [key]: minutes * 60 + seconds
      };
    }

    return {
      ...currentModel,
      [key]: target.value === '' ? '' : Number(target.value)
    };
  }

  private getKeyFromInput(input: HTMLInputElement): string | undefined {
    const formlyKey = input.id.match(/^formly_\d+_[^_]+_(.+)_\d+$/)?.[1];
    if (formlyKey && this.profileItemKeys[formlyKey]) return formlyKey;

    const fieldText = input.closest('formly-field')?.textContent?.trim().replace(/\s+/g, ' ') || '';
    return Object.entries(this.profileItemKeys)
      .find(([, item]) => item.type === 'NUMBER' && fieldText.startsWith(item.label))?.[0];
  }

  private assignProfileOrder(profiles: MetadataProfileValues[]): MetadataProfileValues[] {
    const currentProfile = this.getProfile();
    return profiles.map((metadata: MetadataProfileValues, index: number) => ({
      ...metadata,
      order: metadata.profileId === currentProfile?.id ? 0 : index + 1
    }));
  }

  ngOnDestroy(): void {
    this.elementRef.nativeElement.removeEventListener('input', this.nativeInputHandler, true);
    this.elementRef.nativeElement.removeEventListener('change', this.nativeInputHandler, true);
  }
}

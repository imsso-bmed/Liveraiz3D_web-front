const DICOM_TAG_LABELS = Object.freeze({
  x00020000: 'FileMetaInformationGroupLength',
  x00020001: 'FileMetaInformationVersion',
  x00020002: 'MediaStorageSOPClassUID',
  x00020003: 'MediaStorageSOPInstanceUID',
  x00020010: 'TransferSyntaxUID',
  x00020012: 'ImplementationClassUID',
  x00020013: 'ImplementationVersionName',
  x00020016: 'SourceApplicationEntityTitle',
  x00080005: 'SpecificCharacterSet',
  x00080008: 'ImageType',
  x00080012: 'InstanceCreationDate',
  x00080013: 'InstanceCreationTime',
  x00080016: 'SOPClassUID',
  x00080018: 'SOPInstanceUID',
  x00080020: 'StudyDate',
  x00080021: 'SeriesDate',
  x00080022: 'AcquisitionDate',
  x00080023: 'ContentDate',
  x00080030: 'StudyTime',
  x00080031: 'SeriesTime',
  x00080032: 'AcquisitionTime',
  x00080033: 'ContentTime',
  x00080050: 'AccessionNumber',
  x00080060: 'Modality',
  x00080070: 'Manufacturer',
  x00080080: 'InstitutionName',
  x00080081: 'InstitutionAddress',
  x00080090: 'ReferringPhysicianName',
  x00081010: 'StationName',
  x00081030: 'StudyDescription',
  x0008103e: 'SeriesDescription',
  x00081070: 'OperatorsName',
  x00081090: 'ManufacturerModelName',
  x00100010: 'PatientName',
  x00100020: 'PatientID',
  x00100030: 'PatientBirthDate',
  x00100040: 'PatientSex',
  x00101010: 'PatientAge',
  x00101020: 'PatientSize',
  x00101030: 'PatientWeight',
  x00180015: 'BodyPartExamined',
  x00180050: 'SliceThickness',
  x00180060: 'KVP',
  x00180088: 'SpacingBetweenSlices',
  x00181020: 'SoftwareVersions',
  x00181030: 'ProtocolName',
  x00181100: 'ReconstructionDiameter',
  x00181150: 'ExposureTime',
  x00181151: 'XRayTubeCurrent',
  x00181152: 'Exposure',
  x00181210: 'ConvolutionKernel',
  x00185100: 'PatientPosition',
  x0020000d: 'StudyInstanceUID',
  x0020000e: 'SeriesInstanceUID',
  x00200010: 'StudyID',
  x00200011: 'SeriesNumber',
  x00200012: 'AcquisitionNumber',
  x00200013: 'InstanceNumber',
  x00200032: 'ImagePositionPatient',
  x00200037: 'ImageOrientationPatient',
  x00200052: 'FrameOfReferenceUID',
  x00201041: 'SliceLocation',
  x00280002: 'SamplesPerPixel',
  x00280004: 'PhotometricInterpretation',
  x00280008: 'NumberOfFrames',
  x00280010: 'Rows',
  x00280011: 'Columns',
  x00280030: 'PixelSpacing',
  x00280100: 'BitsAllocated',
  x00280101: 'BitsStored',
  x00280102: 'HighBit',
  x00280103: 'PixelRepresentation',
  x00281050: 'WindowCenter',
  x00281051: 'WindowWidth',
  x00281052: 'RescaleIntercept',
  x00281053: 'RescaleSlope',
  x00281054: 'RescaleType',
  x00400254: 'PerformedProcedureStepDescription',
  x7fe00010: 'PixelData',
});

const TAG_KEY_REGEX = /^x[0-9a-f]{8}$/i;
const DICOM_CORE_GROUPS = new Set(['0002', '0008', '0010', '0018', '0020', '0028']);

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const toTagHexNotation = (tagKey) => {
  const normalized = String(tagKey || '').toLowerCase();
  if (!TAG_KEY_REGEX.test(normalized)) return '';
  const group = normalized.slice(1, 5).toUpperCase();
  const element = normalized.slice(5, 9).toUpperCase();
  return `${group},${element}`;
};

export function isDicomCoreTagKey(tagKey) {
  const normalized = String(tagKey || '').toLowerCase();
  if (!TAG_KEY_REGEX.test(normalized)) return false;
  const group = normalized.slice(1, 5);
  return DICOM_CORE_GROUPS.has(group);
}

export function pickDicomCoreMetadataOnly(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(metadata).filter(([tagKey]) => isDicomCoreTagKey(tagKey)),
  );
}

export function formatDicomTagKey(tagKey) {
  const normalized = String(tagKey || '').toLowerCase();
  if (!TAG_KEY_REGEX.test(normalized)) {
    return String(tagKey || '');
  }

  const name = DICOM_TAG_LABELS[normalized];
  const tagNumber = toTagHexNotation(normalized);
  return name ? `${name}(${tagNumber})` : `UnknownTag(${tagNumber})`;
}

export function mapDicomMetadataKeysWithNames(value) {
  if (Array.isArray(value)) {
    return value.map((item) => mapDicomMetadataKeysWithNames(item));
  }

  if (!isPlainObject(value)) {
    return value;
  }

  const hasVrShape = (
    Object.prototype.hasOwnProperty.call(value, 'vr')
    && Object.prototype.hasOwnProperty.call(value, 'length')
    && Object.prototype.hasOwnProperty.call(value, 'value')
  );

  if (hasVrShape) {
    return {
      ...value,
      value: mapDicomMetadataKeysWithNames(value.value),
    };
  }

  const mapped = {};
  Object.entries(value).forEach(([key, childValue]) => {
    const displayKey = TAG_KEY_REGEX.test(key) ? formatDicomTagKey(key) : key;
    mapped[displayKey] = mapDicomMetadataKeysWithNames(childValue);
  });
  return mapped;
}

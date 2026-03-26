import * as dicomParser from 'dicom-parser';

const DICOM_FILE_EXTENSIONS = ['.dcm', '.dicom'];
const PIXEL_DATA_TAG = 'x7fe00010';
const TEXT_VR_SET = new Set([
  'AE', 'AS', 'CS', 'DA', 'DS', 'DT', 'IS', 'LO', 'LT', 'PN', 'SH', 'ST', 'TM', 'UC', 'UI', 'UR', 'UT',
]);

const toSafeString = (dataSet, tag) => (dataSet.string(tag) || '').trim();

const toSafeNumber = (dataSet, tag) => {
  const raw = toSafeString(dataSet, tag);
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const formatDicomDate = (value) => {
  if (!value || value.length !== 8) return value || '-';
  const year = value.slice(0, 4);
  const month = value.slice(4, 6);
  const day = value.slice(6, 8);
  return `${year}-${month}-${day}`;
};

const isLikelyDicomFile = (file) => {
  const name = file?.name?.toLowerCase?.() || '';
  if (!name) return false;
  if (DICOM_FILE_EXTENSIONS.some((ext) => name.endsWith(ext))) return true;
  return !name.includes('.');
};

const readDicomPrimitiveValue = (dataSet, tag, vr, index = 0) => {
  if (!vr || TEXT_VR_SET.has(vr)) {
    const value = dataSet.string(tag, index);
    return value == null ? null : value.trim();
  }

  switch (vr) {
    case 'US': return dataSet.uint16(tag, index) ?? null;
    case 'SS': return dataSet.int16(tag, index) ?? null;
    case 'UL': return dataSet.uint32(tag, index) ?? null;
    case 'SL': return dataSet.int32(tag, index) ?? null;
    case 'FL': return dataSet.float(tag, index) ?? null;
    case 'FD': return dataSet.double(tag, index) ?? null;
    case 'AT': return dataSet.attributeTag(tag) ?? null;
    default: {
      const value = dataSet.string(tag, index);
      return value == null ? null : value.trim();
    }
  }
};

const buildDicomMetadataObject = (dataSet, depth = 0) => {
  if (!dataSet?.elements || depth > 4) {
    return {};
  }

  const result = {};
  const tags = Object.keys(dataSet.elements).sort();

  for (const tag of tags) {
    const element = dataSet.elements[tag];
    if (!element) continue;

    const vr = element.vr || 'UN';
    const length = Number.isFinite(element.length) ? element.length : null;

    if (tag === PIXEL_DATA_TAG) {
      result[tag] = {
        vr,
        length,
        value: '[omitted pixel data]'
      };
      continue;
    }

    if (Array.isArray(element.items)) {
      result[tag] = {
        vr,
        length,
        value: element.items.map((item) => buildDicomMetadataObject(item?.dataSet, depth + 1)),
      };
      continue;
    }

    let value = null;
    let parsed = false;
    const vm = dataSet.numStringValues(tag);

    if (Number.isFinite(vm) && vm > 1) {
      const values = [];
      for (let i = 0; i < vm; i += 1) {
        try {
          values.push(readDicomPrimitiveValue(dataSet, tag, vr, i));
        } catch {
          values.push(null);
        }
      }
      value = values;
      parsed = true;
    } else {
      try {
        value = readDicomPrimitiveValue(dataSet, tag, vr, 0);
        parsed = true;
      } catch {
        parsed = false;
      }
    }

    if (!parsed || value == null || (typeof value === 'string' && value.length === 0)) {
      value = `[binary or unsupported: vr=${vr}, length=${length ?? 'unknown'}]`;
    }

    result[tag] = {
      vr,
      length,
      value,
    };
  }

  return result;
};

async function parseSingleDicomFile(file) {
  const arrayBuffer = await file.arrayBuffer();
  const byteArray = new Uint8Array(arrayBuffer);
  const dataSet = dicomParser.parseDicom(byteArray, { untilTag: PIXEL_DATA_TAG });
  const fullMetadata = buildDicomMetadataObject(dataSet);

  return {
    patientName: toSafeString(dataSet, 'x00100010'),
    patientId: toSafeString(dataSet, 'x00100020'),
    studyDate: formatDicomDate(toSafeString(dataSet, 'x00080020')),
    studyDescription: toSafeString(dataSet, 'x00081030'),
    modality: toSafeString(dataSet, 'x00080060'),
    performedProcedureStepDescription: toSafeString(dataSet, 'x00400254'),
    seriesInstanceUid: toSafeString(dataSet, 'x0020000e'),
    seriesNumber: toSafeNumber(dataSet, 'x00200011'),
    seriesDescription: toSafeString(dataSet, 'x0008103e'),
    acquisitionNumber: toSafeNumber(dataSet, 'x00200012'),
    instanceNumber: toSafeNumber(dataSet, 'x00200013'),
    sopInstanceUid: toSafeString(dataSet, 'x00080018'),
    fullMetadata,
  };
}

const scoreNullableNumber = (value) => (value == null ? Number.MAX_SAFE_INTEGER : value);

const sortSeries = (seriesList) => {
  return seriesList.sort((a, b) => {
    if (scoreNullableNumber(a.seriesNumber) !== scoreNullableNumber(b.seriesNumber)) {
      return scoreNullableNumber(a.seriesNumber) - scoreNullableNumber(b.seriesNumber);
    }
    return (a.seriesDescription || '').localeCompare(b.seriesDescription || '');
  });
};

const sortAcquisitions = (acquisitionList) => acquisitionList.sort((a, b) => {
  if (scoreNullableNumber(a.acquisitionNumber) !== scoreNullableNumber(b.acquisitionNumber)) {
    return scoreNullableNumber(a.acquisitionNumber) - scoreNullableNumber(b.acquisitionNumber);
  }

  return (a.volumeKey || '').localeCompare(b.volumeKey || '');
});

const buildSeriesKey = (item) => (
  item.seriesInstanceUid || `unknown-${item.seriesNumber || '-'}-${item.seriesDescription || '-'}`
);

const buildVolumeKey = (seriesKey, acquisitionNumber) => (
  `${seriesKey}::acq:${acquisitionNumber == null ? '-' : acquisitionNumber}`
);

const stringifyForCompare = (value) => {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
};

const summarizeSeriesMetadata = (metadataByInstance) => {
  if (!Array.isArray(metadataByInstance) || metadataByInstance.length === 0) {
    return {
      commonMetadata: {},
      varyingTags: [],
      metadataByInstanceCompact: [],
    };
  }

  const allMetadata = metadataByInstance.map((instance) => instance?.metadata || {});
  const candidateTags = Array.from(
    new Set(allMetadata.flatMap((metadata) => Object.keys(metadata || {})))
  );

  const commonMetadata = {};
  const varyingTags = [];

  for (const tag of candidateTags) {
    const baseValue = allMetadata[0]?.[tag];
    const baseString = stringifyForCompare(baseValue);
    let allSame = true;

    for (let index = 1; index < allMetadata.length; index += 1) {
      const current = allMetadata[index];
      if (!(tag in current) || stringifyForCompare(current[tag]) !== baseString) {
        allSame = false;
        break;
      }
    }

    if (allSame) {
      commonMetadata[tag] = baseValue;
    } else {
      varyingTags.push(tag);
    }
  }

  const metadataByInstanceCompact = metadataByInstance.map((instance) => {
    const compactMetadata = {};
    const currentMetadata = instance?.metadata || {};
    varyingTags.forEach((tag) => {
      if (tag in currentMetadata) {
        compactMetadata[tag] = currentMetadata[tag];
      }
    });

    return {
      fileName: instance.fileName,
      filePath: instance.filePath,
      instanceNumber: instance.instanceNumber,
      sopInstanceUid: instance.sopInstanceUid,
      metadata: compactMetadata,
    };
  });

  return {
    commonMetadata,
    varyingTags,
    metadataByInstanceCompact,
  };
};

export async function parseDicomFiles(fileList) {
  const files = Array.from(fileList || []);
  const candidates = files.filter(isLikelyDicomFile);
  const failures = [];
  const parsed = [];

  for (const file of candidates) {
    try {
      const meta = await parseSingleDicomFile(file);
      parsed.push({
        fileName: file.name,
        filePath: file.webkitRelativePath || file.name,
        ...meta,
      });
    } catch (error) {
      failures.push({
        fileName: file.name,
        reason: error?.message || 'DICOM 파싱 실패',
      });
    }
  }

  const seriesMap = new Map();
  parsed.forEach((item) => {
    const seriesKey = buildSeriesKey(item);
    if (!seriesMap.has(seriesKey)) {
      seriesMap.set(seriesKey, {
        seriesKey,
        seriesInstanceUid: item.seriesInstanceUid || '-',
        seriesNumber: item.seriesNumber,
        seriesDescription: item.seriesDescription || '-',
        performedProcedureStepDescription: item.performedProcedureStepDescription || '',
        modality: item.modality || '-',
        instances: 0,
        filePaths: [],
        acquisitionsMap: new Map(),
      });
    }
    const targetSeries = seriesMap.get(seriesKey);
    targetSeries.instances += 1;
    targetSeries.filePaths.push(item.filePath);

    const volumeKey = buildVolumeKey(seriesKey, item.acquisitionNumber);
    if (!targetSeries.acquisitionsMap.has(volumeKey)) {
      targetSeries.acquisitionsMap.set(volumeKey, {
        volumeKey,
        acquisitionKey: volumeKey,
        acquisitionNumber: item.acquisitionNumber,
        seriesKey,
        seriesInstanceUid: targetSeries.seriesInstanceUid,
        seriesNumber: targetSeries.seriesNumber,
        seriesDescription: targetSeries.seriesDescription,
        performedProcedureStepDescription: targetSeries.performedProcedureStepDescription,
        modality: targetSeries.modality,
        instances: 0,
        filePaths: [],
        metadataByInstance: [],
      });
    }

    const targetAcquisition = targetSeries.acquisitionsMap.get(volumeKey);
    targetAcquisition.instances += 1;
    targetAcquisition.filePaths.push(item.filePath);
    targetAcquisition.metadataByInstance.push({
      fileName: item.fileName,
      filePath: item.filePath,
      instanceNumber: item.instanceNumber,
      sopInstanceUid: item.sopInstanceUid,
      metadata: item.fullMetadata,
    });
  });

  const representative = parsed[0] || {};
  const series = sortSeries(Array.from(seriesMap.values())).map((item) => {
    const acquisitions = sortAcquisitions(Array.from(item.acquisitionsMap.values())).map((acquisition) => {
      const summary = summarizeSeriesMetadata(acquisition.metadataByInstance);
      return {
        ...acquisition,
        commonMetadata: summary.commonMetadata,
        varyingTags: summary.varyingTags,
        metadataByInstanceCompact: summary.metadataByInstanceCompact,
      };
    });

    return {
      seriesKey: item.seriesKey,
      seriesInstanceUid: item.seriesInstanceUid,
      seriesNumber: item.seriesNumber,
      seriesDescription: item.seriesDescription,
      performedProcedureStepDescription: item.performedProcedureStepDescription,
      modality: item.modality,
      instances: item.instances,
      filePaths: item.filePaths,
      acquisitionCount: acquisitions.length,
      hasMultipleAcquisitions: acquisitions.length > 1,
      acquisitions,
    };
  });
  const volumeCount = series.reduce((count, item) => count + item.acquisitions.length, 0);

  return {
    totalSelected: files.length,
    candidateCount: candidates.length,
    parsedCount: parsed.length,
    failedCount: failures.length,
    skippedCount: files.length - candidates.length,
    patientName: representative.patientName || '-',
    patientId: representative.patientId || '-',
    studyDate: representative.studyDate || '-',
    studyDescription: representative.studyDescription || '-',
    seriesCount: series.length,
    volumeCount,
    series,
    failures,
  };
}

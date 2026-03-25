import React, { useEffect, useMemo, useState } from 'react';
import {
  formatDicomTagKey,
  isDicomCoreTagKey,
  mapDicomMetadataKeysWithNames,
  pickDicomCoreMetadataOnly,
} from '../features/dicom/dicomTagLabels.js';

const SummaryField = ({ label, value }) => (
  <div className="dicom-summary-field">
    <span className="dicom-summary-label">{label}</span>
    <span className="dicom-summary-value">{value}</span>
  </div>
);

export function DicomSummaryPanel({
  summary,
  isParsing,
  error,
  selectedSeriesKey,
  selectedSeriesInfo,
  selectedNiftiHeaderInfo,
  onSelectSeries,
  canDownloadSelectedNifti,
  selectedNiftiFileName,
  onDownloadSelectedNifti,
  canDownloadSelectedNiftiGzip,
  onDownloadSelectedNiftiGzip,
  isCompressingNifti,
}) {
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [isNiftiHeaderOpen, setIsNiftiHeaderOpen] = useState(false);

  useEffect(() => {
    setIsInfoOpen(false);
    setIsNiftiHeaderOpen(false);
  }, [selectedSeriesKey]);

  const selectedSeriesMetadata = selectedSeriesInfo?.metadataByInstance || [];
  const selectedSeriesCommonMetadata = selectedSeriesInfo?.commonMetadata || {};
  const selectedSeriesVaryingTags = selectedSeriesInfo?.varyingTags || [];
  const selectedSeriesCoreVaryingTagsNamed = useMemo(() => (
    selectedSeriesVaryingTags
      .filter((tag) => isDicomCoreTagKey(tag))
      .map((tag) => formatDicomTagKey(tag))
  ), [selectedSeriesVaryingTags]);

  const selectedSeriesCommonCoreMetadata = useMemo(
    () => pickDicomCoreMetadataOnly(selectedSeriesCommonMetadata),
    [selectedSeriesCommonMetadata],
  );
  const selectedSeriesCommonMetadataNamed = useMemo(
    () => mapDicomMetadataKeysWithNames(selectedSeriesCommonCoreMetadata),
    [selectedSeriesCommonCoreMetadata],
  );
  const selectedSeriesMetadataNamed = useMemo(() => (
    selectedSeriesMetadata.map((item) => ({
      ...item,
      metadata: mapDicomMetadataKeysWithNames(pickDicomCoreMetadataOnly(item?.metadata || {})),
    }))
  ), [selectedSeriesMetadata]);

  const infoJson = useMemo(() => {
    if (!isInfoOpen || selectedSeriesMetadata.length === 0) {
      return '';
    }

    return JSON.stringify(
      {
        seriesKey: selectedSeriesInfo?.seriesKey,
        seriesNumber: selectedSeriesInfo?.seriesNumber,
        seriesDescription: selectedSeriesInfo?.seriesDescription,
        modality: selectedSeriesInfo?.modality,
        instances: selectedSeriesInfo?.instances,
        commonMetadata: selectedSeriesCommonMetadataNamed,
        varyingTags: selectedSeriesCoreVaryingTagsNamed,
        metadataByInstance: selectedSeriesMetadataNamed,
      },
      null,
      2,
    );
  }, [
    isInfoOpen,
    selectedSeriesInfo,
    selectedSeriesMetadata,
    selectedSeriesCommonMetadataNamed,
    selectedSeriesMetadataNamed,
    selectedSeriesCoreVaryingTagsNamed,
  ]);

  const niftiHeaderJson = useMemo(
    () => JSON.stringify(selectedNiftiHeaderInfo || {}, null, 2),
    [selectedNiftiHeaderInfo],
  );

  if (isParsing) {
    return <p className="dicom-summary-message">파일을 읽고 있습니다...</p>;
  }

  if (error) {
    return <p className="dicom-summary-message">파싱 실패: {error}</p>;
  }

  if (!summary) {
    return <p className="dicom-summary-message">파일을 선택하면 파싱 결과가 여기에 표시됩니다.</p>;
  }

  return (
    <>
      <div className="dicom-summary-section">
        <h4>Patient / Study</h4>
        <SummaryField label="Patient Name" value={summary.patientName} />
        <SummaryField label="Patient ID" value={summary.patientId} />
        <SummaryField label="Study Date" value={summary.studyDate} />
        <SummaryField label="Study Desc" value={summary.studyDescription} />
      </div>

      <div className="dicom-summary-section">
        <h4>Volume List ({summary.series.length})</h4>
        <div className="dicom-series-actions">
          <button
            id="dicomInfoBtn"
            type="button"
            className="dicom-download-btn"
            onClick={() => setIsInfoOpen(true)}
            disabled={selectedSeriesMetadata.length === 0}
          >
            Info
          </button>
          <button
            id="niftiHeaderInfoBtn"
            type="button"
            className="dicom-download-btn"
            onClick={() => setIsNiftiHeaderOpen(true)}
            disabled={!selectedNiftiHeaderInfo}
          >
            NIfTI Header
          </button>
          <button
            id="downloadSelectedNiftiBtn"
            type="button"
            className="dicom-download-btn"
            onClick={() => onDownloadSelectedNifti?.()}
            disabled={!canDownloadSelectedNifti}
          >
            Download NIfTI
          </button>
          <button
            id="downloadSelectedNiftiGzipBtn"
            type="button"
            className="dicom-download-btn"
            onClick={() => onDownloadSelectedNiftiGzip?.()}
            disabled={!canDownloadSelectedNiftiGzip}
          >
            {isCompressingNifti ? 'Compressing...' : 'Download NIfTI.GZ'}
          </button>
          <span className="dicom-selected-file" title={selectedNiftiFileName || ''}>
            {selectedNiftiFileName || 'Series 선택 후 NIfTI 생성'}
          </span>
        </div>
        {summary.series.length === 0 ? (
          <p className="dicom-summary-message">파싱된 Series 정보가 없습니다.</p>
        ) : (
          <table className="dicom-series-table">
            <thead>
              <tr>
                <th>No</th>
                <th>Description</th>
                <th>Modality</th>
                <th>Instances</th>
              </tr>
            </thead>
            <tbody>
              {summary.series.map((item, index) => {
                const isSelected = selectedSeriesKey === item.seriesKey;
                return (
                  <tr
                    key={item.seriesKey}
                    className={isSelected ? 'dicom-series-row is-selected' : 'dicom-series-row'}
                    onClick={() => onSelectSeries?.(item.seriesKey)}
                  >
                    <td>{item.seriesNumber == null ? index + 1 : item.seriesNumber}</td>
                    <td>{item.seriesDescription || '-'}</td>
                    <td>{item.modality || '-'}</td>
                    <td>{item.instances}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {summary.failures.length > 0 && (
        <div className="dicom-summary-section">
          <h4>파싱 실패 파일</h4>
          <ul className="dicom-failure-list">
            {summary.failures.slice(0, 5).map((failure) => (
              <li key={`${failure.fileName}-${failure.reason}`}>
                {failure.fileName} ({failure.reason})
              </li>
            ))}
          </ul>
          {summary.failures.length > 5 && (
            <p className="dicom-summary-message">외 {summary.failures.length - 5}개</p>
          )}
        </div>
      )}

      {isInfoOpen && (
        <div className="dicom-info-overlay" role="presentation" onClick={() => setIsInfoOpen(false)}>
          <div
            className="dicom-info-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Selected DICOM Metadata"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dicom-info-header">
              <strong>Selected DICOM Metadata</strong>
              <button
                type="button"
                className="dicom-info-close"
                onClick={() => setIsInfoOpen(false)}
              >
                Close
              </button>
            </div>
            <pre className="dicom-info-pre">{infoJson}</pre>
          </div>
        </div>
      )}

      {isNiftiHeaderOpen && (
        <div className="dicom-info-overlay" role="presentation" onClick={() => setIsNiftiHeaderOpen(false)}>
          <div
            className="dicom-info-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Selected NIfTI Header"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dicom-info-header">
              <strong>Selected NIfTI Header</strong>
              <button
                type="button"
                className="dicom-info-close"
                onClick={() => setIsNiftiHeaderOpen(false)}
              >
                Close
              </button>
            </div>
            <pre className="dicom-info-pre">{niftiHeaderJson}</pre>
          </div>
        </div>
      )}
    </>
  );
}

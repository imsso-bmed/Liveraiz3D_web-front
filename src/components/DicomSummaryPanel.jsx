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

const getSeriesGroupTitle = (series) => (
  series?.performedProcedureStepDescription || series?.seriesDescription || '-'
);

export function DicomSummaryPanel({
  summary,
  isParsing,
  error,
  selectedVolumeKey,
  selectedVolumeInfo,
  selectedNiftiHeaderInfo,
  onSelectVolume,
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
  }, [selectedVolumeKey]);

  const selectedVolumeMetadata = selectedVolumeInfo?.metadataByInstance || [];
  const selectedVolumeCommonMetadata = selectedVolumeInfo?.commonMetadata || {};
  const selectedVolumeVaryingTags = selectedVolumeInfo?.varyingTags || [];
  const selectedVolumeCoreVaryingTagsNamed = useMemo(() => (
    selectedVolumeVaryingTags
      .filter((tag) => isDicomCoreTagKey(tag))
      .map((tag) => formatDicomTagKey(tag))
  ), [selectedVolumeVaryingTags]);

  const selectedVolumeCommonCoreMetadata = useMemo(
    () => pickDicomCoreMetadataOnly(selectedVolumeCommonMetadata),
    [selectedVolumeCommonMetadata],
  );
  const selectedVolumeCommonMetadataNamed = useMemo(
    () => mapDicomMetadataKeysWithNames(selectedVolumeCommonCoreMetadata),
    [selectedVolumeCommonCoreMetadata],
  );
  const selectedVolumeMetadataNamed = useMemo(() => (
    selectedVolumeMetadata.map((item) => ({
      ...item,
      metadata: mapDicomMetadataKeysWithNames(pickDicomCoreMetadataOnly(item?.metadata || {})),
    }))
  ), [selectedVolumeMetadata]);

  const infoJson = useMemo(() => {
    if (!isInfoOpen || selectedVolumeMetadata.length === 0) {
      return '';
    }

    return JSON.stringify(
      {
        volumeKey: selectedVolumeInfo?.volumeKey,
        seriesKey: selectedVolumeInfo?.seriesKey,
        seriesNumber: selectedVolumeInfo?.seriesNumber,
        seriesDescription: selectedVolumeInfo?.seriesDescription,
        acquisitionNumber: selectedVolumeInfo?.acquisitionNumber,
        modality: selectedVolumeInfo?.modality,
        instances: selectedVolumeInfo?.instances,
        commonMetadata: selectedVolumeCommonMetadataNamed,
        varyingTags: selectedVolumeCoreVaryingTagsNamed,
        metadataByInstance: selectedVolumeMetadataNamed,
      },
      null,
      2,
    );
  }, [
    isInfoOpen,
    selectedVolumeInfo,
    selectedVolumeMetadata,
    selectedVolumeCommonMetadataNamed,
    selectedVolumeMetadataNamed,
    selectedVolumeCoreVaryingTagsNamed,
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
        <h4>Volume List ({summary.volumeCount ?? 0})</h4>
        <div className="dicom-series-actions">
          <button
            id="dicomInfoBtn"
            type="button"
            className="dicom-download-btn"
            onClick={() => setIsInfoOpen(true)}
            disabled={selectedVolumeMetadata.length === 0}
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
            {selectedNiftiFileName || 'Volume 선택 후 NIfTI 생성'}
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
                const groupTitle = getSeriesGroupTitle(item);
                return (
                  <React.Fragment key={item.seriesKey}>
                    <tr className="dicom-series-group-row">
                      <td>{item.seriesNumber == null ? index + 1 : item.seriesNumber}</td>
                      <td>
                        <div className="dicom-series-title">{groupTitle}</div>
                        <div className="dicom-series-subtitle">
                          {item.seriesDescription && item.seriesDescription !== groupTitle
                            ? `${item.seriesDescription} · `
                            : ''}
                          {item.acquisitionCount > 1
                            ? `Acquisitions ${item.acquisitionCount}`
                            : 'Acquisition 1'}
                        </div>
                      </td>
                      <td>{item.modality || '-'}</td>
                      <td>{item.instances}</td>
                    </tr>
                    {(item.acquisitions || []).map((volume) => {
                      const isSelected = selectedVolumeKey === volume.volumeKey;
                      const acquisitionLabel = volume.acquisitionNumber == null
                        ? 'Acquisition -'
                        : `Acquisition ${volume.acquisitionNumber}`;

                      return (
                        <tr
                          key={volume.volumeKey}
                          className={isSelected ? 'dicom-acquisition-row is-selected' : 'dicom-acquisition-row'}
                          onClick={() => onSelectVolume?.(volume.volumeKey)}
                        >
                          <td>{volume.acquisitionNumber == null ? '-' : volume.acquisitionNumber}</td>
                          <td>
                            <div className="dicom-acquisition-title">{acquisitionLabel}</div>
                            <div className="dicom-acquisition-subtitle">{groupTitle}</div>
                          </td>
                          <td>{volume.modality || '-'}</td>
                          <td>{volume.instances}</td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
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

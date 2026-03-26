import React from 'react';
import { DicomSummaryPanel } from './DicomSummaryPanel.jsx';

export function MeshSidebar({
  dicomSummary,
  isDicomParsing,
  dicomParseError,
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
  return (
    <div id="meshSidebar">
      <button id="closeSidebarBtn" className="mobile-close-btn">
        ✕ 닫기
      </button>
      <div id="meshList"></div>
      <section id="dicomSummary" aria-live="polite">
        <h3 id="dicomSummaryTitle">DICOM Summary</h3>
        <div id="dicomSummaryContent">
          <DicomSummaryPanel
            summary={dicomSummary}
            isParsing={isDicomParsing}
            error={dicomParseError}
            selectedVolumeKey={selectedVolumeKey}
            selectedVolumeInfo={selectedVolumeInfo}
            selectedNiftiHeaderInfo={selectedNiftiHeaderInfo}
            onSelectVolume={onSelectVolume}
            canDownloadSelectedNifti={canDownloadSelectedNifti}
            selectedNiftiFileName={selectedNiftiFileName}
            onDownloadSelectedNifti={onDownloadSelectedNifti}
            canDownloadSelectedNiftiGzip={canDownloadSelectedNiftiGzip}
            onDownloadSelectedNiftiGzip={onDownloadSelectedNiftiGzip}
            isCompressingNifti={isCompressingNifti}
          />
        </div>
      </section>
      <div id="segmentEditControllers">
        <div>Diameter</div>
        <input id="brushSlider" type="range" min="0" max="1" step="0.01" />
      </div>
    </div>
  );
}

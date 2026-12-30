import React, { useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../api/client';
import { COLORS, RADIUS, SPACING } from '../theme/tokens';
import { AppButton } from './AppButton';
import { ConfirmModal } from './ConfirmModal';

interface Props {
  label: string;
  imageUrl?: string | null;
  uploadEndpoint: string;
  deleteEndpoint: string;
  fallbackIcon?: keyof typeof Ionicons.glyphMap;
  fallbackInitials?: string;
  onUpdated: (newUrl: string) => void;
  circular?: boolean;
}

const MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

export const ImageUploadField: React.FC<Props> = ({
  label,
  imageUrl,
  uploadEndpoint,
  deleteEndpoint,
  fallbackIcon = 'person-outline',
  fallbackInitials,
  onUpdated,
  circular = true,
}) => {
  const [staged, setStaged] = useState<{
    uri: string;
    base64: string;
    mimeType: string;
    sizeBytes: number;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const pickImage = async () => {
    setErrorMsg('');
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission Required', 'Allow photo library access to choose an image.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.75,
        base64: true,
      });

      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];

      const mime = (asset.mimeType || 'image/jpeg').toLowerCase();
      if (!ALLOWED_MIME.has(mime)) {
        setErrorMsg('Unsupported format. Please select a JPEG, PNG, or WEBP image.');
        return;
      }
      if (!asset.base64) {
        setErrorMsg('Unable to read image data. Please pick another image.');
        return;
      }

      const estimatedBytes = Math.floor((asset.base64.length * 3) / 4);
      if (asset.fileSize && asset.fileSize > MAX_BYTES) {
        setErrorMsg('Image exceeds 2 MB size limit.');
        return;
      }
      if (estimatedBytes > MAX_BYTES) {
        setErrorMsg('Encoded image exceeds 2 MB size limit.');
        return;
      }

      setStaged({
        uri: asset.uri,
        base64: asset.base64,
        mimeType: mime,
        sizeBytes: asset.fileSize || estimatedBytes,
      });
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Could not open image picker'));
    }
  };

  const confirmUpload = async () => {
    if (!staged) return;
    setUploading(true);
    setErrorMsg('');
    try {
      const res = await api.post(uploadEndpoint, {
        base64Data: staged.base64,
        mimeType: staged.mimeType,
      });
      const updated = res.data?.data;
      const nextUrl = updated?.profilePicture ?? updated?.avatarUrl ?? updated?.logoUrl ?? '';
      setStaged(null);
      onUpdated(nextUrl);
      Alert.alert('Uploaded', `${label} saved successfully.`);
    } catch (err) {
      const msg = extractApiError(err, 'Upload failed');
      setErrorMsg(msg);
      Alert.alert('Upload Failed', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = async () => {
    setUploading(true);
    setErrorMsg('');
    try {
      await api.delete(deleteEndpoint);
      setConfirmRemove(false);
      setStaged(null);
      onUpdated('');
    } catch (err) {
      const msg = extractApiError(err, 'Failed to remove image');
      setErrorMsg(msg);
      Alert.alert('Error', msg);
    } finally {
      setUploading(false);
    }
  };

  const previewUri = staged?.uri || imageUrl || '';

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <View style={[styles.previewBox, circular && styles.circle]}>
          {uploading ? (
            <ActivityIndicator color={COLORS.primaryBright} />
          ) : previewUri ? (
            <Image source={{ uri: previewUri }} style={[styles.img, circular && styles.circle]} />
          ) : fallbackInitials ? (
            <Text style={styles.initials}>{fallbackInitials}</Text>
          ) : (
            <Ionicons name={fallbackIcon} size={28} color={COLORS.textMuted} />
          )}
        </View>

        <View style={styles.actionsCol}>
          {staged ? (
            <View style={styles.btnRow}>
              <AppButton
                title="Upload Preview"
                compact
                loading={uploading}
                onPress={confirmUpload}
                style={{ flex: 1 }}
              />
              <AppButton
                title="Discard"
                variant="ghost"
                compact
                disabled={uploading}
                onPress={() => setStaged(null)}
              />
            </View>
          ) : (
            <View style={styles.btnRow}>
              <AppButton
                title={imageUrl ? 'Replace' : 'Choose Image'}
                variant="secondary"
                compact
                icon="image-outline"
                loading={uploading}
                onPress={pickImage}
                style={{ flex: 1 }}
              />
              {imageUrl ? (
                <AppButton
                  title="Remove"
                  variant="danger"
                  compact
                  disabled={uploading}
                  onPress={() => setConfirmRemove(true)}
                />
              ) : null}
            </View>
          )}
          <Text style={styles.hint}>
            {staged
              ? `Ready to upload (${Math.max(1, Math.round(staged.sizeBytes / 1024))} KB)`
              : 'JPEG, PNG or WEBP • Max 2 MB'}
          </Text>
        </View>
      </View>

      {errorMsg ? <Text style={styles.error}>{errorMsg}</Text> : null}

      <ConfirmModal
        visible={confirmRemove}
        title={`Remove ${label}?`}
        message="This will remove the saved image and revert to the default placeholder."
        confirmLabel="Remove"
        danger
        loading={uploading}
        onConfirm={handleRemove}
        onCancel={() => setConfirmRemove(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: SPACING.md,
    backgroundColor: COLORS.surfaceElevated,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  label: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  previewBox: {
    width: 68,
    height: 68,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  circle: {
    borderRadius: 34,
  },
  img: {
    width: '100%',
    height: '100%',
  },
  initials: {
    color: COLORS.primaryBright,
    fontSize: 20,
    fontWeight: '900',
  },
  actionsCol: {
    flex: 1,
    gap: 6,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  hint: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  error: {
    color: COLORS.danger,
    fontSize: 12,
    marginTop: 8,
    fontWeight: '600',
  },
});
